/**
 * RomService for the Acorns with sixteen paged ("sideways") ROM sockets: one
 * system image holding the OS and BASIC, shown through the descriptor's label
 * rather than as overridable pages, and a ROM of the user's choice in any
 * socket. What each socket is for is the machine's own list.
 */

import type { SidewaysRomSlot } from '@/machines/machine.ts';
import { SingleRomService } from '@/machines/shared/single-rom-service.ts';

export abstract class AcornRomService<M extends { loadROM(data: Uint8Array): void }> extends SingleRomService<M> {
  protected override readonly showSlot = false;

  abstract get sidewaysSlots(): readonly SidewaysRomSlot[];
  abstract installSidewaysRom(index: number, data: Uint8Array): void;

  async setSidewaysRom(index: number, data: Uint8Array, label: string): Promise<void> {
    const ops = this.host()?.roms;
    if (!ops) return;
    await ops.persistSideways(index, data, label);
    await ops.rebuild();
  }

  async resetSidewaysRom(index: number): Promise<void> {
    const ops = this.host()?.roms;
    if (!ops) return;
    await ops.clearSideways(index);
    await ops.rebuild();
  }
}
