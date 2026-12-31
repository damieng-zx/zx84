import { parseTiDumps } from '@/media/cartridge/ti-cartridge.ts';
import type { BootCartridgeRequest, CartridgeSlot, RomService, RomSlotInfo, SidewaysRomSlot } from '@/machines/machine.ts';
import { unpackTiCartridge } from '../cartridge.ts';
import { TI99_FIRMWARE_SIZE } from '../constants.ts';
import { TI99_DISK_ROM_SIZE } from '../disk-rom.ts';
import { diskCartridge, diskCartridgeRequest, identifyDiskCartridge } from '../disk-cartridges.ts';
import { TI99_ROMS } from '../models.ts';
import type { Ti99Machine } from '../ti99-machine.ts';

/** The cartridge port. Plugging one in or out switches the console off and on. */
class Ti99CartridgeSlot implements CartridgeSlot {
  constructor(private readonly machine: Ti99Machine) {}

  get name(): string { return this.machine.memory.cartridge.name; }
  get defaultName(): string {
    const { fitted, name, grom } = this.machine.memory.cartridge;
    return fitted && name === '' ? identifyDiskCartridge(grom)?.cartridge.label ?? '' : '';
  }

  /** Takes what the shell kept (`packTiCartridge`), or a single raw dump. */
  insert(data: Uint8Array, name: string): void {
    this.machine.insertCartridge(unpackTiCartridge(data) ?? parseTiDumps([{ name, data }]), name);
  }

  eject(): void { this.machine.ejectCartridge(); }
}

/**
 * The console ROM and its GROMs, as two sockets. They differ in size, so a file
 * goes to the one it fits whichever it is dropped on, and one of 32K fills both.
 */
export class Ti99RomService implements RomService {
  readonly cartridge: CartridgeSlot;

  constructor(private readonly machine: Ti99Machine) { this.cartridge = new Ti99CartridgeSlot(machine); }

  get bootCartridge(): BootCartridgeRequest | null {
    const cartridge = diskCartridge(this.machine.defaultCartridge);
    return cartridge && diskCartridgeRequest(cartridge);
  }

  get systemSlots(): readonly RomSlotInfo[] {
    const ops = this.machine.host?.roms;
    return TI99_ROMS.map(({ label: title }, index): RomSlotInfo => {
      const own = ops?.cachedPage(index) ?? null;
      return { index, title, label: own?.label ?? title, size: own?.size ?? 0, overridden: own !== null };
    });
  }

  installSystemRom(data: Uint8Array): void { this.machine.loadROM(data); }

  async setSystemRom(data: Uint8Array, label: string, _page?: number): Promise<void> {
    const ops = this.machine.host?.roms;
    if (!ops) return;
    if (data.length === TI99_FIRMWARE_SIZE) {
      for (const [index, rom] of TI99_ROMS.entries()) {
        await ops.persistPage(index, data.subarray(rom.offset, rom.offset + rom.size), `${label} (${rom.label})`);
      }
    } else {
      const index = TI99_ROMS.findIndex((rom) => rom.size === data.length);
      if (index < 0) {
        this.machine.onStatus?.(`${label} is ${data.length} bytes: the console ROM is 8192, its GROMs 24576, and both together 32768`);
        return;
      }
      await ops.persistPage(index, data, label);
    }
    await ops.rebuild();
  }

  /** The disk controller's own socket, for TI's ROM in place of the one fetched. */
  get sidewaysSlots(): readonly SidewaysRomSlot[] {
    const { disk } = this.machine;
    if (!disk.fitted) return [];
    return [{
      index: 0, title: 'Disk controller ROM', label: disk.romLoaded ? 'Libre99' : '',
      size: disk.romLoaded ? disk.rom.length : 0, overridden: false,
    }];
  }

  installSidewaysRom(_index: number, data: Uint8Array): void { this.machine.disk.loadRom(data); }

  async setSidewaysRom(index: number, data: Uint8Array, label: string): Promise<void> {
    const ops = this.machine.host?.roms;
    if (!ops) return;
    if (data.length !== TI99_DISK_ROM_SIZE || data[0] !== 0xAA) {
      this.machine.onStatus?.(`${label} is not a disk controller ROM, which is ${TI99_DISK_ROM_SIZE} bytes and starts with AA`);
      return;
    }
    await ops.persistSideways(index, data, label);
    await ops.rebuild();
  }

  async resetSidewaysRom(index: number): Promise<void> {
    const ops = this.machine.host?.roms;
    if (!ops) return;
    await ops.clearSideways(index);
    await ops.rebuild();
  }

  async resetSystemRom(page?: number): Promise<void> {
    const ops = this.machine.host?.roms;
    if (!ops) return;
    if (page === undefined) await ops.clearFull();
    else await ops.clearPage(page);
    await ops.rebuild();
  }
}
