/**
 * TRS-80 on-demand inspection: the memory map, as the model and its options
 * decode it (rows high to low, as the banks pane lists them), and the BASIC
 * program and variables (Level II, Model III and Disk BASIC share a layout).
 */

import { parseTrs80Basic, parseTrs80BasicVariables } from '@/basic/trs80-basic-parser.ts';

import type { MachineInspection, MemoryMapSnapshot } from '@/machines/machine.ts';
import type { Trs80Machine } from '../trs80-machine.ts';

const hex2 = (v: number) => v.toString(16).toUpperCase().padStart(2, '0');

export class Trs80Inspection implements MachineInspection {
  constructor(private readonly machine: Trs80Machine) {}

  basicListing() { return parseTrs80Basic(this.machine.memory.snapshot()); }

  basicVars() { return parseTrs80BasicVariables(this.machine.memory.snapshot()); }

  memoryMap(): MemoryMapSnapshot {
    const m = this.machine;
    if (m.variant.model3) {
      return {
        slots: [
          { range: '4000-FFFF', read: 'RAM (48K)' },
          { range: '3C00-3FFF', read: 'Video RAM', flags: ['screen'] },
          { range: '3800-3BFF', read: 'Keyboard' },
          { range: '0000-37FF', read: 'Model III ROM (37E8-37E9: printer status)' },
        ],
        registers: [
          { name: 'INT mask E0', value: hex2(m.board.intMask) },
          { name: 'NMI mask E4', value: hex2(m.board.nmiMask) },
          { name: 'EC', value: hex2(m.board.ec) },
          { name: 'Drives F4', value: hex2(m.board.driveSelect) },
        ],
      };
    }
    const ei = m.expansion.fitted;
    return {
      slots: [
        { range: '8000-FFFF', read: ei ? 'Expansion Interface RAM (32K)' : '(empty)' },
        { range: '4000-7FFF', read: 'RAM (16K)' },
        { range: '3C00-3FFF', read: 'Video RAM', flags: ['screen'] },
        { range: '3800-3BFF', read: 'Keyboard' },
        { range: '3000-37FF', read: ei ? '(empty; 37E0-37EF Expansion Interface)' : '(empty)' },
        { range: '0000-2FFF', read: 'Level II ROM' },
      ],
      registers: ei ? [{ name: 'Drives 37E0', value: hex2(m.expansion.driveSelect) }] : [],
    };
  }
}
