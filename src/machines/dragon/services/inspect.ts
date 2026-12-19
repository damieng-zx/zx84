import { parseDragonBasic, parseCocoBasicVariables } from '@/basic/coco-basic-parser.ts';

import type { MachineInspection, MemoryMapSnapshot } from '@/machines/machine.ts';
import type { DragonMachine } from '../dragon-machine.ts';

const hex4 = (v: number) => v.toString(16).toUpperCase().padStart(4, '0');

export class DragonInspection implements MachineInspection {
  constructor(private readonly machine: DragonMachine) {}

  basicListing() { return parseDragonBasic(this.machine.basicRam(), this.machine.fdcPresent); }

  basicVars() { return parseCocoBasicVariables(this.machine.basicRam()); }

  memoryMap(): MemoryMapSnapshot {
    const m = this.machine;
    const sam = m.sam;
    const cart = m.fdcPresent ? 'DragonDOS 1.0' : m.cartridgeName || '(no cartridge)';
    const screenEnd = (sam.displayBase & 0x7FFF) + sam.bytesPerRow * Math.ceil(192 / sam.linesPerRow) - 1;
    return {
      slots: [
        { range: 'FFE0-FFFF', read: 'Vectors (from BFE0-BFFF)' },
        { range: 'FFC0-FFDF', read: 'SAM control (write only)' },
        { range: 'FF40-FF5F', read: m.fdcPresent ? 'WD2797 and drive latch' : 'Expansion I/O' },
        { range: 'FF20-FF3F', read: 'PIA 1' },
        { range: 'FF00-FF1F', read: 'PIA 0' },
        { range: 'C000-FEFF', read: cart },
        { range: '8000-BFFF', read: 'Dragon 32 BASIC' },
        { range: `${hex4(sam.displayBase & 0x7FFF)}-${hex4(Math.min(screenEnd, 0x7FFF))}`, read: 'Display (RAM)', flags: ['screen'] },
        { range: '0000-7FFF', read: 'RAM' },
      ],
      registers: [
        { name: 'Map type', value: sam.ty ? '1 (32K RAM alias on write)' : '0 (ROM)' },
        { name: 'CPU rate', value: ['slow', 'address-dependent', 'fast', 'fast'][sam.r] },
        { name: 'Display mode V', value: String(sam.v) },
        { name: 'Display offset F', value: hex4(sam.displayBase & 0x7FFF) },
      ],
    };
  }
}
