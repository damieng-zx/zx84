/**
 * Acorn 1770 disc interface: the Model B+'s own, and the Model B's upgrade.
 *
 * The WD1770 is mapped at &FE84-&FE87 (status/command, track, sector, data)
 * with the drive-control latch at &FE80-&FE83, the two halves the other way
 * round from the 8271's so that software can tell them apart. The latch is a
 * write-only register (a 74LS173/174); see `AcornWd1770Interface` for its bits.
 */

import { AcornWd1770Interface } from '@/machines/shared/acorn/wd1770-interface.ts';
import { SSD_SECTORS_PER_TRACK } from '@/media/floppy/ssd.ts';
import type { BbcDiscController } from './disc-controller.ts';

const CTRL_DRIVE1 = 0x02;

export class BbcDfs1770 extends AcornWd1770Interface implements BbcDiscController {
  constructor(onInterrupt?: (asserted: boolean) => void) {
    super(SSD_SECTORS_PER_TRACK, onInterrupt);
  }

  /** Bit 1 selects drive 1, otherwise drive 0 (the board derives DS1 as the
   *  inverse of DS0, so the two bits are not a binary drive number). */
  protected selectedDrive(control: number): 0 | 1 { return (control & CTRL_DRIVE1) ? 1 : 0; }

  read(addr: number): number {
    const reg = addr & 0xFF;
    // The drive-control latch is write-only: its outputs drive the disc lines,
    // not the data bus, so reads float high. Acorn DFS's presence probe reads
    // it and requires a bit set, so it must not echo the value.
    return reg >= 0x84 && reg <= 0x87 ? this.readRegister(reg) : 0xFF;
  }

  write(addr: number, val: number): void {
    const reg = addr & 0xFF;
    if (reg >= 0x80 && reg <= 0x83) this.writeControl(val);
    else if (reg >= 0x84 && reg <= 0x87) this.writeRegister(reg, val);
  }
}
