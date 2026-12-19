import { parseDragonBasic, parseCocoBasicVariables } from '@/basic/coco-basic-parser.ts';

import type { MachineInspection, MemoryMapSnapshot } from '@/machines/machine.ts';
import type { DragonMachine } from '../dragon-machine.ts';

const hex4 = (v: number) => v.toString(16).toUpperCase().padStart(4, '0');

export class DragonInspection implements MachineInspection {
  constructor(private readonly machine: DragonMachine) {}

  /** The relocated 64K interpreter starts at $C000. Its RAM workspace
   * extends above $7FFF and the disk cartridge is paged out. */
  private get allRam(): boolean { return this.machine.model === 'dragon64' && this.machine.sam.ty; }

  basicListing() {
    return parseDragonBasic(this.machine.basicRam(), this.machine.fdcPresent && !this.allRam, this.allRam ? 0xC000 : 0x8000);
  }

  basicVars() { return parseCocoBasicVariables(this.machine.basicRam(), this.allRam ? 0xC000 : 0x8000); }

  memoryMap(): MemoryMapSnapshot {
    const m = this.machine;
    const sam = m.sam;
    const cart = m.fdcPresent ? m.diskRomName : m.cartridgeName || '(no cartridge)';
    const expanded = m.model === 'dragon64';
    const mask = m.memory.ram.length - 1;
    const base = sam.displayBase & mask;
    const screenEnd = base + sam.bytesPerRow * Math.ceil(192 / sam.linesPerRow) - 1;
    return {
      slots: [
        { range: 'FFE0-FFFF', read: 'Vectors (from BFE0-BFFF)' },
        { range: 'FFC0-FFDF', read: 'SAM control (write only)' },
        { range: 'FF40-FF5F', read: m.fdcPresent ? 'WD2797 and drive latch' : 'Expansion I/O' },
        { range: 'FF20-FF3F', read: 'PIA 1' },
        ...(expanded ? [
          { range: 'FF08-FF1F', read: 'PIA 0 and ACIA mirrors' },
          { range: 'FF04-FF07', read: 'R6551 serial port' },
          { range: 'FF00-FF03', read: 'PIA 0' },
        ] : [{ range: 'FF00-FF1F', read: 'PIA 0' }]),
        { range: 'C000-FEFF', read: this.allRam ? 'RAM (64K BASIC)' : cart },
        { range: '8000-BFFF', read: this.allRam ? 'RAM' : `${m.name} BASIC` },
        { range: `${hex4(base)}-${hex4(Math.min(screenEnd, mask))}`, read: 'Display (RAM)', flags: ['screen'] },
        { range: '0000-7FFF', read: expanded && !sam.ty && sam.p1 ? 'Upper RAM page' : 'RAM' },
      ],
      registers: [
        { name: 'Map type', value: this.allRam ? '1 (all RAM)' : sam.ty ? '1 (32K RAM alias on write)' : '0 (ROM)' },
        ...(expanded ? [{ name: 'BASIC ROM', value: m.memory.romOffset ? '2 (relocated)' : '1 (compatible)' }] : []),
        { name: 'CPU rate', value: ['slow', 'address-dependent', 'fast', 'fast'][sam.r] },
        { name: 'Display mode V', value: String(sam.v) },
        { name: 'Display offset F', value: hex4(base) },
      ],
    };
  }
}
