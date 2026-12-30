/**
 * Colecovision RomService — the 8KB BIOS socket and the cartridge slot.
 * Inserting or removing a cartridge power-cycles the machine so the BIOS
 * title screen hands control to (or takes it back from) the game — matching
 * real hardware. The shell restarts the machine afterwards.
 */

import type { CartridgeSlot, MachineHost } from '@/machines/machine.ts';
import { SingleRomService } from '@/machines/shared/single-rom-service.ts';
import type { ColecovisionMachine } from '@/machines/colecovision/colecovision-machine.ts';

class ColecovisionCartridgeSlot implements CartridgeSlot {
  constructor(private readonly m: ColecovisionMachine) {}

  get name(): string { return this.m.cartridgeName; }

  insert(data: Uint8Array, name: string): void {
    this.m.stop();
    this.m.insertCartridge(data, name);
    this.m.reset();
  }

  eject(): void {
    this.m.stop();
    this.m.ejectCartridge();
    this.m.reset();
  }
}

export class ColecovisionRomService extends SingleRomService<ColecovisionMachine> {
  private readonly slot: ColecovisionCartridgeSlot;

  constructor(machine: ColecovisionMachine, host: () => MachineHost | null) {
    super(machine, host);
    this.slot = new ColecovisionCartridgeSlot(machine);
  }

  override get cartridge(): CartridgeSlot { return this.slot; }
}
