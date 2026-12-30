/**
 * SG-1000 / SC-3000 RomService: the cartridge slot, and no other ROM. A
 * cartridge goes in and out with the power off, so either restarts the machine.
 */

import type { CartridgeSlot, MachineHost } from '@/machines/machine.ts';
import { SingleRomService } from '@/machines/shared/single-rom-service.ts';
import type { Sg1000Machine } from '../sg1000-machine.ts';
import { sgCartridgeImage } from '../cartridge.ts';

class Sg1000CartridgeSlot implements CartridgeSlot {
  constructor(private readonly m: Sg1000Machine) {}

  get name(): string { return this.m.cartridgeName; }

  insert(data: Uint8Array, name: string): void {
    const image = sgCartridgeImage(data);
    if (!image) {
      throw new Error(data.length === 0
        ? 'The file is empty'
        : `The file is ${Math.ceil(data.length / 1024)}K; a cartridge holds up to 48K, or a multiple of 16K up to 4096K if it switches banks`);
    }
    this.m.stop();
    this.m.insertCartridge(image, name);
    this.m.reset();
    // Nothing else starts a machine whose only ROM is its cartridge.
    void this.m.start();
  }

  eject(): void {
    this.m.stop();
    this.m.ejectCartridge();
    this.m.reset();
    void this.m.start();
  }
}

export class Sg1000RomService extends SingleRomService<Sg1000Machine> {
  protected override readonly showSlot = false;
  private readonly slot: Sg1000CartridgeSlot;

  constructor(machine: Sg1000Machine, host: () => MachineHost | null) {
    super(machine, host);
    this.slot = new Sg1000CartridgeSlot(machine);
  }

  /** None while the SF-7000 is plugged into it. */
  override get cartridge(): CartridgeSlot | null { return this.machine.sf7000.fitted ? null : this.slot; }
}
