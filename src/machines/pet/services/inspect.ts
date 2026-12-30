/** PET on-demand inspection: the memory-layout pane and BASIC. */

import { parsePetBasic, parsePetBasicVariables } from '@/basic/pet-basic-parser.ts';
import type { MachineInspection, MemoryMapSnapshot, MemoryMapSlot } from '@/machines/machine.ts';
import { hex8 } from '@/utils/hex.ts';
import type { PetMachine } from '../pet-machine.ts';

function petMemoryMap(m: PetMachine): MemoryMapSnapshot {
  const { memory, board, video } = m;
  const control = memory.boardControl;
  const paged = (control & 0x80) !== 0;
  const ramTop = memory.ramSize - 1;
  const hex = (n: number): string => n.toString(16).toUpperCase().padStart(4, '0');
  const upper = 2 | ((control >> 3) & 1), lower = (control >> 2) & 1;
  const slots: MemoryMapSlot[] = [];
  /** A range of ROM or I/O, or the RAM board over it. */
  const add = (range: string, read: string, block: number, through = false, extra: Partial<MemoryMapSlot> = {}): void => {
    slots.push({ range, read: paged && !through ? `64K board, block ${block}` : read, ...(through || !paged ? extra : {}) });
  };
  add('F000-FFFF', 'KERNAL ROM', upper);
  add('E800-EFFF', 'I/O', upper, (control & 0x40) !== 0);
  add('E000-E7FF', 'Editor ROM', upper);
  add('C000-DFFF', 'BASIC ROM', upper);
  add('B000-BFFF', board.basic === 4 ? 'BASIC ROM' : 'Empty ROM socket', lower);
  add('9000-AFFF', 'Empty ROM sockets', lower);
  add('8000-8FFF', 'Screen', lower, (control & 0x20) !== 0, { flags: ['screen'] });
  if (ramTop < 0x7FFF) slots.push({ range: `${hex(ramTop + 1)}-7FFF`, read: 'Empty' });
  slots.push({ range: `0000-${hex(ramTop)}`, read: 'RAM' });
  return {
    slots,
    registers: [
      { name: 'Characters', value: video.lowerCase ? 'Lower case' : 'Graphics' },
      ...(memory.board ? [{ name: 'FFF0', value: hex8(control) }] : []),
    ],
  };
}

export class PetInspection implements MachineInspection {
  constructor(private readonly m: PetMachine) {}

  memoryMap() { return petMemoryMap(this.m); }
  basicListing() { return parsePetBasic(this.m.memory.ram, this.m.board.basic); }
  basicVars() { return parsePetBasicVariables(this.m.memory.ram, this.m.board.basic); }
}
