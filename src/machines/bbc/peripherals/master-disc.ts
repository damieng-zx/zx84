/**
 * The disc interface of the Master 128 and the Compact: a WD1770 (WD1772) at
 * &FE28-&FE2B (status/command, track, sector, data) and a drive-control latch at
 * &FE24-&FE27. Unlike the Model B's, the latch can be read back, and its bits are
 * in another order.
 * What each does is plain from the machine's two filing systems, which write it:
 *
 *   bits 0, 1  drive select
 *   bit 2      controller reset, active low
 *   bit 4      head
 *   bit 5      density: high = single (the DFS), low = double (the ADFS)
 */

import { ADFS_SECTORS_PER_TRACK } from '@/media/floppy/adfs.ts';
import { AcornWd1770Interface } from '@/machines/shared/acorn/wd1770-interface.ts';
import { SSD_SECTORS_PER_TRACK } from '@/media/floppy/ssd.ts';
import type { BbcDiscController } from './disc-controller.ts';

const DRIVE0 = 0x01;
const DRIVE1 = 0x02;
const MASTER_BITS = { side: 0x10, singleDensity: 0x20, reset: 0x04 } as const;

export class BbcMasterDisc extends AcornWd1770Interface implements BbcDiscController {
  constructor(onInterrupt?: (asserted: boolean) => void) {
    super(SSD_SECTORS_PER_TRACK, onInterrupt, MASTER_BITS);
  }

  /** Each drive has its own select line; with neither raised drive 0 stays the
   *  default so a command still has somewhere to go. */
  protected selectedDrive(control: number): 0 | 1 {
    return (control & DRIVE1) !== 0 && (control & DRIVE0) === 0 ? 1 : 0;
  }

  read(addr: number): number {
    return (addr & 8) !== 0 ? this.readRegister(addr) : this.control;
  }

  write(addr: number, val: number): void {
    if ((addr & 8) !== 0) { this.writeRegister(addr, val); return; }
    this.writeControl(val);
    // A track being formatted is laid out for the filing system that is at it.
    this.fdc.setFormatSectorsPerTrack((val & MASTER_BITS.singleDensity) !== 0 ? SSD_SECTORS_PER_TRACK : ADFS_SECTORS_PER_TRACK);
  }
}
