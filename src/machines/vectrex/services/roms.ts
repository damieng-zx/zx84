import type { CartridgeSlot } from '@/machines/machine.ts';
import { SingleRomService } from '@/machines/shared/single-rom-service.ts';
import type { VectrexMachine } from '../vectrex-machine.ts';

/** The cartridge port. Inserting or ejecting power-cycles the console: the
 *  executive decides at boot whether to run the cart or Mine Storm. */
class VectrexCartridgeSlot implements CartridgeSlot {
  constructor(private readonly m: VectrexMachine) {}

  get name(): string { return this.m.cartridgeName; }

  insert(data: Uint8Array, name: string): void {
    this.m.swapCartridge(() => {
      if (!this.m.memory.cart.insert(data, name)) {
        this.m.onStatus?.(`Unsupported cartridge: ${data.length} bytes`);
        return;
      }
      this.m.onStatus?.(this.m.memory.cart.hasHeader
        ? `Cartridge: ${name}`
        : `Cartridge: ${name} (no "g GCE" header: the executive will run Mine Storm)`);
    });
  }

  eject(): void {
    this.m.swapCartridge(() => {
      this.m.memory.cart.eject();
      this.m.onStatus?.('Cartridge ejected');
    });
  }
}

/** One system ROM (the 8K Mine Storm + executive image) and the cart port. */
export class VectrexRomService extends SingleRomService<VectrexMachine> {
  private readonly slot = new VectrexCartridgeSlot(this.machine);
  override get cartridge(): CartridgeSlot { return this.slot; }
}
