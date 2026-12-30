import type { CartridgeSlot } from '@/machines/machine.ts';
import { SingleRomService } from '@/machines/shared/single-rom-service.ts';
import type { Atari2600Machine } from '../atari2600-machine.ts';
import { Atari2600Cartridge } from '../cartridge.ts';

/** The cartridge slot. Changing the cartridge switches the console off and on. */
class Atari2600CartridgeSlot implements CartridgeSlot {
  constructor(private readonly m: Atari2600Machine) {}

  get name(): string { return this.m.memory.cart.name; }
  insert(data: Uint8Array, name: string): void {
    if (!Atari2600Cartridge.fits(data.length)) throw new Error(`No 2600 cartridge is ${data.length} bytes`);
    this.m.fitCartridge(data, name);
  }
  eject(): void { this.m.ejectCartridge(); }
}

/** No system ROM, only the slot. */
export class Atari2600RomService extends SingleRomService<Atari2600Machine> {
  protected override readonly showSlot = false;
  private readonly slot = new Atari2600CartridgeSlot(this.machine);
  override get cartridge(): CartridgeSlot { return this.slot; }
}
