/**
 * Common face of a fitted BBC disc controller.
 *
 * The Model B shipped (or could be upgraded) with one of two floppy
 * interfaces — the original Intel 8271 or the later WD1770 — or none at all.
 * The machine holds whichever is fitted behind this interface, so the IO
 * decode, the disk service and the frame probe stay controller-agnostic.
 */

import type { AcornDiscController } from '@/machines/shared/acorn/disc-controller.ts';

export interface BbcDiscController extends AcornDiscController {
  /** Read a register in the floppy window (0xFE80-0xFE87; 0xFE24-0xFE2F on the
   *  Master). */
  read(addr: number): number;
  /** Write a register in the floppy window. */
  write(addr: number, val: number): void;
}
