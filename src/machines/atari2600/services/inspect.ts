import type { MachineInspection, MemoryMapSnapshot } from '@/machines/machine.ts';
import type { Atari2600Machine } from '../atari2600-machine.ts';
import { boardInfo } from '../boards.ts';

/** The memory map, for the layout pane and the debugger: the addresses programs
 *  use, of the many each part answers at. */
export class Atari2600Inspection implements MachineInspection {
  constructor(private readonly machine: Atari2600Machine) {}

  memoryMap(): MemoryMapSnapshot {
    const { cart } = this.machine.memory;
    return {
      columns: ['Read', 'Write'],
      slots: [
        ...cart.layout().map(({ from, to, read, write }) => ({ range: `${hex4(0xF000 + from)}-${hex4(0xF000 + to)}`, read, write })),
        { range: '0280-029F', read: '6532 ports and timer', write: '6532 ports and timer' },
        { range: '0080-00FF', read: 'RAM (6532)', write: 'RAM (6532)' },
        { range: '0000-007F', read: 'TIA', write: 'TIA' },
      ],
      registers: cart.fitted ? [
        { name: 'Cartridge', value: boardInfo(cart.board).label },
        { name: 'Bank', value: cart.banksInUse },
      ] : [],
    };
  }
}

const hex4 = (v: number): string => v.toString(16).toUpperCase().padStart(4, '0');
