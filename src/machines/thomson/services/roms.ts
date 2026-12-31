import type { CartridgeSlot } from '@/machines/machine.ts';
import { SingleRomService } from '@/machines/shared/single-rom-service.ts';
import type { ThomsonMachine } from '../thomson-machine.ts';

export class ThomsonRoms extends SingleRomService<ThomsonMachine> {
  private readonly slot = new Slot(this.machine);

  override get cartridge(): CartridgeSlot { return this.slot; }

  override async setSystemRom(data: Uint8Array, label: string): Promise<void> {
    if (data.length !== this.machine.memory.rom.length) throw new Error(this.machine.romSizeError);
    await super.setSystemRom(data, label);
  }
}

class Slot implements CartridgeSlot {
  constructor(private readonly machine: ThomsonMachine) {}

  get name(): string { return this.machine.memory.cartridge.name; }

  /** With no name it is the shell offering the BASIC that comes with the machine.
   *  A restored snapshot may have it already, or the user may not want it. */
  insert(data: Uint8Array, name: string): void {
    const { machine } = this;
    if (name === '' && (!machine.basicFitted || machine.memory.cartridge.fitted)) return;
    if (!machine.insertCartridge(data, name)) throw new Error('A Thomson cartridge holds 1 to 65,536 bytes');
  }

  eject(): void { this.machine.ejectCartridge(); }
}
