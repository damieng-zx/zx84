import type { CartridgeSlot } from '@/machines/machine.ts';
import { SingleRomService } from '@/machines/shared/single-rom-service.ts';
import { cartridgeProblem } from '../cartridge.ts';
import type { VideopacMachine } from '../videopac-machine.ts';

/** The cartridge slot. The BIOS starts the cartridge from reset, so changing it
 *  resets the console. */
class VideopacCartridgeSlot implements CartridgeSlot {
  constructor(private readonly m: VideopacMachine) {}

  get name(): string { return this.m.memory.cartridgeName; }

  insert(data: Uint8Array, name: string): void {
    if (cartridgeProblem(data)) {
      this.m.onStatus?.(`Unsupported cartridge: ${data.length} bytes`);
      return;
    }
    this.m.swapCartridge(data, name);
    this.m.onStatus?.(`Cartridge: ${name}`);
  }

  eject(): void {
    this.m.swapCartridge(null);
    this.m.onStatus?.('Cartridge ejected');
  }
}

/** The BIOS and the cartridge slot. */
export class VideopacRomService extends SingleRomService<VideopacMachine> {
  private readonly slot = new VideopacCartridgeSlot(this.machine);
  override get cartridge(): CartridgeSlot { return this.slot; }
}
