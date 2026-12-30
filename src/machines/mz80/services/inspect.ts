/** MZ-80 on-demand inspection: the memory map (rows high to low, as the banks
 *  pane lists them). */

import type { MachineInspection, MemoryMapSnapshot } from '@/machines/machine.ts';
import type { Mz80Machine } from '../mz80-machine.ts';

export class Mz80Inspection implements MachineInspection {
  constructor(private readonly m: Mz80Machine) {}

  memoryMap(): MemoryMapSnapshot {
    const { board } = this.m;
    return {
      slots: [
        { range: 'E00C-FFFF', read: '(empty)' },
        { range: 'E000-E00B', read: 'I/O: 8255, 8253, sound and tempo' },
        { range: 'D000-DFFF', read: 'Video RAM (1K, repeated)', flags: ['screen'] },
        { range: '1000-CFFF', read: 'RAM (48K)' },
        { range: '0000-0FFF', read: this.m.variant.systemRomLabel },
      ],
      registers: [
        { name: 'Picture', value: board.pictureOn ? 'on' : 'blanked' },
        { name: 'SML/CAP', value: board.capitals ? 'capitals' : 'small letters' },
      ],
    };
  }
}
