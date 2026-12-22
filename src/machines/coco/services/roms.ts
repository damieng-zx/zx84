import type { CartridgeSlot } from '@/machines/machine.ts';
import { SingleRomService } from '@/machines/shared/single-rom-service.ts';
import type { CocoMachine } from '../coco-machine.ts';

/** The cartridge port. Plugging a Program Pak in or out is done with the
 *  power off, so either one power-cycles the machine: an autostart pak then
 *  takes over from Color BASIC through the CART line. */
class CocoCartridgeSlot implements CartridgeSlot {
  constructor(private readonly m: CocoMachine) {}

  get name(): string { return this.m.cartridgeName; }

  insert(data: Uint8Array, name: string): void {
    if (this.m.fdcPresent) {
      this.m.onStatus?.('The disk controller fills the cartridge port: take it out in the Peripherals pane first');
      return;
    }
    if (!this.m.insertCartridge(data, name)) {
      this.m.onStatus?.(`Unsupported cartridge: ${data.length} bytes (a CoCo Program Pak is up to 16K)`);
    }
  }

  eject(): void { this.m.ejectCartridge(); }
}

/** The CoCo has one system-ROM image (Extended Color BASIC then Color BASIC,
 *  the two 8K chips concatenated), replaceable from the ROM pane, and a
 *  cartridge port. */
export class CocoRomService extends SingleRomService<CocoMachine> {
  private readonly slot = new CocoCartridgeSlot(this.machine);
  override get cartridge(): CartridgeSlot { return this.slot; }
}
