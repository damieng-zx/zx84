/**
 * The system-ROM service shared by the Commodore machines whose firmware is a
 * set of separately-overridable ROM chips concatenated end to end (the C64's
 * BASIC/KERNAL/chargen, the VIC-20's, the C128's six, the Plus/4's): the
 * socket list, the override splice rules, the "a whole image dropped on any
 * socket fills every socket" rule, and the drives' DOS-ROM sockets.
 *
 * A machine supplies the socket layout (labels, chip sizes, offsets) and how it
 * reads a cartridge file. The host owns override storage and
 * the rebuild (`RomHostOps`); with no host attached (headless), the setters
 * are no-ops beyond validation.
 */

import type {
  CartridgeSlot, MachineHost, RomService, RomSlotInfo, SidewaysRomSlot,
} from '@/machines/machine.ts';
import { cbmDriveRomSlots, installCbmDriveRom } from '@/machines/shared/cbm/drive-services.ts';
import type { CbmDriveBus } from '@/machines/shared/cbm/drive-bus.ts';

/** One system-ROM socket: its label, its chip's size, and where the chip
 *  starts in the concatenated default image. */
export interface CbmRomSocket {
  readonly label: string;
  readonly size: number;
  readonly offset: number;
}

/** The socket layout of chips that sit end to end in the image. */
export function cbmRomSockets(labels: readonly string[], sizes: readonly number[]): readonly CbmRomSocket[] {
  let offset = 0;
  return labels.map((label, i) => {
    const socket = { label, size: sizes[i], offset };
    offset += sizes[i];
    return socket;
  });
}

/** The drives' DOS-ROM sockets, one per fitted drive (the C64's and 128's
 *  drives, the VIC-20's, the Plus/4's): `cbmDriveRomSlots` over the bus. */
export class CbmDosRomSockets {
  constructor(private readonly bus: CbmDriveBus, private readonly host: () => MachineHost | null) {}

  get slots(): readonly SidewaysRomSlot[] { return cbmDriveRomSlots(this.bus); }

  install(index: number, data: Uint8Array): void { installCbmDriveRom(this.bus, index, data); }

  async set(index: number, data: Uint8Array, label: string): Promise<void> {
    const ops = this.host()?.roms;
    if (!ops) return;
    await ops.persistSideways(index, data, label);
    await ops.rebuild();
  }

  async reset(index: number): Promise<void> {
    const ops = this.host()?.roms;
    if (!ops) return;
    await ops.clearSideways(index);
    await ops.rebuild();
  }
}

/** What of a machine its ROM service reaches: its ROMs, its cartridge port
 *  and its drives. */
export interface CbmRomMachine<C> {
  readonly host: MachineHost | null;
  readonly iec: CbmDriveBus;
  loadROM(data: Uint8Array): void;
  readonly cartridge: C | null;
  readonly cartridgeFile: string;
  mountCartridge(cart: C, file: string): void;
  ejectCartridge(): void;
  readonly onStatus: ((msg: string) => void) | null;
}

/** A machine's reading of a cartridge file. */
export type CbmCartridgeParser<C> = (data: Uint8Array, name: string) => { cart: C } | { error: string };

/** The cartridge port: named by the file its cartridge came from, or by the
 *  cartridge itself when that came with a snapshot. */
class CbmCartridgeSlot<C extends { readonly name: string }> implements CartridgeSlot {
  constructor(private readonly m: CbmRomMachine<C>, private readonly parse: CbmCartridgeParser<C>) {}

  get name(): string {
    const cart = this.m.cartridge;
    return cart ? this.m.cartridgeFile || cart.name || 'Cartridge' : '';
  }

  insert(data: Uint8Array, name: string): void {
    const parsed = this.parse(data, name);
    if ('error' in parsed) { this.m.onStatus?.(parsed.error); return; }
    this.m.mountCartridge(parsed.cart, name);
  }

  eject(): void { this.m.ejectCartridge(); }
}

export class CbmRomService<
  C extends { readonly name: string }, S extends CartridgeSlot | null = CartridgeSlot,
> implements RomService {
  readonly cartridge: S;
  private readonly host: () => MachineHost | null;
  /** The drives' DOS-ROM sockets. */
  private readonly dosRoms: CbmDosRomSockets;

  constructor(
    private readonly m: CbmRomMachine<C>,
    /** The sockets, in override order. */
    private readonly sockets: readonly CbmRomSocket[],
    /** Null for a machine with no cartridge port (`S` is then null too). */
    parseCartridge: S extends null ? null : CbmCartridgeParser<C>,
  ) {
    this.host = () => m.host;
    this.dosRoms = new CbmDosRomSockets(m.iec, this.host);
    this.cartridge = (parseCartridge ? new CbmCartridgeSlot<C>(m, parseCartridge) : null) as S;
  }

  get systemSlots(): readonly RomSlotInfo[] {
    const ops = this.host()?.roms;
    return this.sockets.map(({ label: title }, index): RomSlotInfo => {
      const p = ops?.cachedPage(index) ?? null;
      return { index, title, label: p?.label ?? title, size: p?.size ?? 0, overridden: p !== null };
    });
  }

  installSystemRom(data: Uint8Array): void { this.m.loadROM(data); }

  async setSystemRom(data: Uint8Array, label: string, page?: number): Promise<void> {
    const ops = this.host()?.roms;
    if (!ops) return;
    if (page === undefined) {
      await ops.persistFull(data, label);
      await ops.rebuild();
      return;
    }
    // The whole image, dropped on any socket, fills every socket — the real
    // ROM layout — so a combined dump "just works" regardless of which socket
    // triggered the load.
    const sockets = this.sockets;
    const last = sockets[sockets.length - 1];
    const total = last.offset + last.size;
    if (data.length >= total) {
      for (let i = 0; i < sockets.length; i++) {
        const { offset, size, label: name } = sockets[i];
        await ops.persistPage(i, data.subarray(offset, offset + size), `${label} (${name})`);
      }
    } else {
      await ops.persistPage(page, data.subarray(0, sockets[page]?.size ?? 0), label);
    }
    await ops.rebuild();
  }

  async resetSystemRom(page?: number): Promise<void> {
    const ops = this.host()?.roms;
    if (!ops) return;
    if (page === undefined) await ops.clearFull();
    else await ops.clearPage(page);
    await ops.rebuild();
  }

  /** The drives' DOS ROMs, one socket per drive model fitted. */
  get sidewaysSlots(): readonly SidewaysRomSlot[] {
    return this.dosRoms.slots;
  }

  installSidewaysRom(index: number, data: Uint8Array): void { this.dosRoms.install(index, data); }

  async setSidewaysRom(index: number, data: Uint8Array, label: string): Promise<void> {
    await this.dosRoms.set(index, data, label);
  }

  async resetSidewaysRom(index: number): Promise<void> {
    await this.dosRoms.reset(index);
  }
}
