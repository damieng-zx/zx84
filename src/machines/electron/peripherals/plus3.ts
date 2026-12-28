/**
 * Acorn Plus 3 disc interface: a WD1770 floppy controller, a drive-control
 * latch and the ADFS ROM (paged in as ROM 4), on the Electron's 1 MHz bus.
 *
 *   &FCC0        drive-control latch (write-only)
 *   &FCC4-&FCC7  WD1770 status/command, track, sector, data
 *
 * The latch's bits are `AcornWd1770Interface`'s. The controller's DRQ and
 * command-completion lines are wired to the CPU's NMI, and ADFS moves each byte
 * from an NMI handler.
 *
 * Reference: Acorn Electron Plus 3 service manual; MAME `plus3.cpp` (register
 * map and latch decode).
 */

import { AcornWd1770Interface } from '@/machines/shared/acorn/wd1770-interface.ts';
import { ADFS_SECTORS_PER_TRACK } from '@/media/floppy/adfs.ts';

const CTRL_DRIVE0 = 0x01;
const CTRL_DRIVE1 = 0x02;

export const PLUS3_ROM_PAGE = 4;
/** Where the ACP 1770 DFS ROM goes in place of ADFS. Every DFS ROM for this
 *  interface ends its calls with `LDA #&80 : STA &FE05`, which pages ROM 0 back
 *  in, so it only keeps running when it is itself ROM 0.
 *
 *  Known limit: this DFS keeps its workspace in main RAM (&0E00-&18FF, PAGE
 *  &1900) and trusts the catalogue it holds at &0E00-&0FFF between calls, so a
 *  title that loads a file over that range and then uses the disc again fails
 *  ("Sector not found at :3", "File not found", "Channel"). That is how this
 *  DFS behaves on a real Plus 3, not an emulation fault: about a quarter of the
 *  Electron .ssd collection was mastered for the Slogger Pegasus 400 instead,
 *  whose DFS keeps its workspace in 2K of RAM on the interface (PAGE stays at
 *  &E00) and moves data by polling. Running those needs the Pegasus DFS ROM,
 *  which is not available, so the board is not modelled. */
export const DFS_ROM_PAGE = 0;

export class ElectronPlus3 extends AcornWd1770Interface {
  constructor(onInterrupt?: (asserted: boolean) => void) { super(ADFS_SECTORS_PER_TRACK, onInterrupt); }

  /** Each drive has its own select line; with neither raised drive 0 stays the
   *  default so a command still has somewhere to go. */
  protected selectedDrive(control: number): 0 | 1 {
    return (control & CTRL_DRIVE1) && !(control & CTRL_DRIVE0) ? 1 : 0;
  }

  /** Read from FRED (`addr` is the full 0xFCxx address); null when not ours. */
  read(addr: number): number | null {
    if (addr >= 0xFCC4 && addr <= 0xFCC7) return this.readRegister(addr);
    // The latch is write-only: its outputs drive the disc, not the data bus.
    if (addr === 0xFCC0) return 0xFF;
    return null;
  }

  write(addr: number, val: number): boolean {
    if (addr === 0xFCC0) { this.writeControl(val); return true; }
    if (addr >= 0xFCC4 && addr <= 0xFCC7) { this.writeRegister(addr, val); return true; }
    return false;
  }

  /** Sectors per track a disc format lays down: 16 for ADFS, 10 for DFS. */
  setFormatSectors(count: number): void { this.fdc.setFormatSectorsPerTrack(count); }
}
