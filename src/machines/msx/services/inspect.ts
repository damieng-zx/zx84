/**
 * MSX on-demand inspection: the memory-layout pane and MSX BASIC.
 *
 * Separate from the frame probe because these are asked for on demand and may
 * allocate, while `sample()` runs every rAF and must not.
 */

import type { MachineInspection, MemoryMapSnapshot } from '@/machines/machine.ts';
import { parseMsxBasic, parseMsxBasicVariables } from '@/basic/msx-basic-parser.ts';
import { hex8 } from '@/utils/hex.ts';
import type { MsxMachine } from '../msx-machine.ts';
import type { MsxDevice } from '../msx-memory.ts';

const LABELS: Readonly<Record<MsxDevice, string>> = {
  empty: '(empty)',
  bios: 'ROM',
  'sub-rom': 'Sub ROM',
  firmware: 'Data Bank ROM',
  cartridge: 'Cartridge',
  ram: 'RAM',
  mapper: 'RAM',
  disk: 'Disk ROM',
  'disk-registers': 'Disk registers',
};

/** Build the MSX memory-layout snapshot: four 16KB pages each selecting one of
 *  four primary slots via the 2-bit fields of PPI port A (0xA8), and on an MSX2
 *  a sub-slot and a RAM segment too. */
function msxMemoryMap(m: MsxMachine): MemoryMapSnapshot | null {
  const mem = m.memory;
  const ranges = ['0000-3FFF', '4000-7FFF', '8000-BFFF', 'C000-FFFF'];
  const slots = ranges.map((range, page) => {
    const { device, segment } = mem.pageSource(page);
    return { range, read: segment === null ? LABELS[device] : `${LABELS[device]} ${segment}` };
  });

  const registers = [{ name: 'Port A8', value: hex8(mem.getPrimarySlot()) }];
  for (let slot = 0; slot < 4; slot++) {
    // The value written, which is what the BIOS works with; it reads inverted.
    if (mem.isExpanded(slot)) registers.push({ name: `Slot ${slot} sub-slots`, value: hex8(~mem.getExpansionRegister(slot) & 0xFF) });
  }
  if (mem.cartridgeMapper !== 'plain') registers.push({ name: 'Mapper', value: mem.cartridgeMapper });
  return { slots, registers };
}

export class MsxInspection implements MachineInspection {
  constructor(private readonly m: MsxMachine) {}

  memoryMap() { return msxMemoryMap(this.m); }

  // MSX BASIC's program and variable tables live in the physical RAM slot.
  basicListing() { return parseMsxBasic(this.m.memory.ramSnapshot()); }

  basicVars() { return parseMsxBasicVariables(this.m.memory.ramSnapshot()); }
}
