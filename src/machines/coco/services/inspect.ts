/**
 * CoCo on-demand inspection: the memory map as the SAM decodes it (rows high
 * to low, as the banks pane lists them), and the BASIC program and variables
 * (Color, Extended and Disk BASIC share a layout).
 */

import { parseCocoBasic, parseCocoBasicVariables } from '@/basic/coco-basic-parser.ts';

import type { MachineInspection, MemoryMapSnapshot } from '@/machines/machine.ts';
import type { CocoMachine } from '../coco-machine.ts';

const hex4 = (v: number) => v.toString(16).toUpperCase().padStart(4, '0');

export class CocoInspection implements MachineInspection {
  constructor(private readonly machine: CocoMachine) {}

  basicListing() { return parseCocoBasic(this.machine.memory.ram); }

  basicVars() { return parseCocoBasicVariables(this.machine.memory.ram); }

  memoryMap(): MemoryMapSnapshot {
    const m = this.machine;
    const sam = m.sam;
    const rom = (label: string) => (sam.ty ? 'RAM' : label);
    const cart = m.fdcPresent ? 'Disk BASIC 1.1 (FD-500)'
      : m.cartridgeName !== '' ? `Cartridge: ${m.cartridgeName}` : '(no cartridge)';
    const screenEnd = sam.displayBase + sam.bytesPerRow * Math.ceil(192 / sam.linesPerRow) - 1;
    return {
      slots: [
        { range: 'FFE0-FFFF', read: 'Vectors (from BFE0-BFFF)' },
        { range: 'FFC0-FFDF', read: 'SAM control (write only)' },
        { range: 'FF40-FF5F', read: m.fdcPresent ? 'FD-500 (DSKREG, WD1793)' : 'Cartridge I/O (empty)' },
        { range: 'FF20-FF3F', read: 'PIA 1' },
        { range: 'FF00-FF1F', read: 'PIA 0' },
        { range: 'C000-FEFF', read: rom(cart) },
        { range: 'A000-BFFF', read: rom('Color BASIC ROM') },
        { range: '8000-9FFF', read: rom('Extended Color BASIC ROM') },
        { range: `${hex4(sam.displayBase)}-${hex4(Math.min(screenEnd, 0xFFFF))}`, read: 'Display (RAM)', flags: ['screen'] },
        { range: '0000-7FFF', read: 'RAM' },
      ],
      registers: [
        { name: 'Map type', value: sam.ty ? '1 (all RAM)' : '0 (ROM)' },
        { name: 'CPU rate', value: ['slow', 'address-dependent', 'fast', 'fast'][sam.r] },
        { name: 'Display mode V', value: String(sam.v) },
        { name: 'Display offset F', value: hex4(sam.displayBase) },
      ],
    };
  }
}
