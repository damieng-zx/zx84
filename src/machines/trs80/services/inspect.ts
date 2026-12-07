/**
 * TRS-80 on-demand inspection: the memory map.
 */

import type { MachineInspection, MemoryMapSnapshot } from '@/machines/machine.ts';
import type { Trs80Machine } from '../trs80-machine.ts';

export class Trs80Inspection implements MachineInspection {
  constructor(private readonly machine: Trs80Machine) {}

  memoryMap(): MemoryMapSnapshot {
    void this.machine;
    return {
      slots: [
        { range: '0000-2FFF', read: 'Level II ROM' },
        { range: '3000-37FF', read: '(empty)' },
        { range: '3800-3BFF', read: 'Keyboard' },
        { range: '3C00-3FFF', read: 'Video RAM', flags: ['screen'] },
        { range: '4000-7FFF', read: 'RAM (16K)' },
        { range: '8000-FFFF', read: '(empty)' },
      ],
      registers: [],
    };
  }
}
