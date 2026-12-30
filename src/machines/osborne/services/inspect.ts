/** Osborne 1 on-demand inspection: the memory map as the bank ports set it. */

import type { MachineInspection, MemoryMapSnapshot } from '@/machines/machine.ts';
import type { OsborneMachine } from '../osborne-machine.ts';

export class OsborneInspection implements MachineInspection {
  constructor(private readonly m: OsborneMachine) {}

  memoryMap(): MemoryMapSnapshot {
    const { romMode, bit9 } = this.m.memory;
    return {
      slots: [
        { range: 'F000-FFFF', read: bit9 ? 'Dim RAM' : 'Video RAM', flags: ['screen'] },
        { range: 'C000-EFFF', read: bit9 ? 'Dim RAM' : 'RAM' },
        { range: '4000-BFFF', read: 'RAM' },
        { range: '2000-3FFF', read: romMode ? 'I/O chips' : 'RAM' },
        { range: '0000-1FFF', read: romMode ? 'Monitor ROM (4K, twice)' : 'RAM' },
      ],
      registers: [
        { name: 'ROM mode', value: romMode ? 'on' : 'off' },
        { name: 'BIT 9', value: bit9 ? 'on' : 'off' },
      ],
    };
  }
}
