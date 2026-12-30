/**
 * Commodore PET timing and frame geometry.
 *
 * Everything runs off a 16 MHz crystal and the CPU gets 1 MHz of it. The first
 * boards make their video from a chain of counters: 64 cycles to a line and 260
 * lines to a frame, of which 200 are shown, so a frame is a sixtieth of a second
 * wherever the machine was sold. Later boards have a 6845 whose registers the
 * editor ROM sets, and the ROMs of the 50 Hz machines set it differently:
 *
 *             cycles   lines   frame
 *   counters      64     260   16640 cycles, 60.1 Hz
 *   4032 50Hz     50     400   20000 cycles, 50.0 Hz
 *   8032 50Hz     64     313   20032 cycles, 49.9 Hz
 *
 * An 80-column board shows two characters in each cycle, the others one.
 *
 * The monitor is built in and its size controls are set to fill the tube, so a
 * full text screen is given the tube's 4:3 here whatever its dots come to.
 */

import type { CbmTiming } from '@/machines/shared/cbm/cbm-machine.ts';
import type { PetBoard } from './models.ts';

export const PET_CLOCK = 1_000_000;

/** The counters' frame. */
export const PET_CYCLES_PER_LINE = 64;
export const PET_LINES = 260;
export const PET_VISIBLE_LINES = 200;

export const PET_DISCRETE_TIMING: CbmTiming = {
  ntsc: false, clockHz: PET_CLOCK, cyclesPerLine: PET_CYCLES_PER_LINE, linesPerFrame: PET_LINES,
  cyclesPerFrame: PET_CYCLES_PER_LINE * PET_LINES,
};
/** The frames the 50 Hz editor ROMs set the 6845 up for. A program can set it
 *  otherwise; the machine goes by the registers. */
export const PET_CRTC40_TIMING: CbmTiming = {
  ntsc: false, clockHz: PET_CLOCK, cyclesPerLine: 50, linesPerFrame: 400, cyclesPerFrame: 50 * 400,
};
export const PET_CRTC80_TIMING: CbmTiming = {
  ntsc: false, clockHz: PET_CLOCK, cyclesPerLine: 64, linesPerFrame: 313, cyclesPerFrame: 64 * 313,
};

export function petTiming(board: PetBoard): CbmTiming {
  return !board.crtc ? PET_DISCRETE_TIMING : board.columns === 80 ? PET_CRTC80_TIMING : PET_CRTC40_TIMING;
}

export interface PetScreen {
  readonly width: number;
  readonly height: number;
  readonly activeWidth: number;
  /** Lines there is room for: the tallest screen the ROM makes. */
  readonly activeHeight: number;
  readonly borderLeft: number;
  readonly borderTop: number;
  readonly pixelAspectX: number;
}

/** The frame buffer. The counters show 25 rows of 8 lines; the 6845 spaces rows
 *  out in lower case, to 10 lines on a 4032 and 9 on an 8032, and closes them up
 *  again (in the middle of the tube) for graphics. */
export function petScreen(board: PetBoard): PetScreen {
  const activeWidth = board.columns * 8;
  const textLines = !board.crtc ? 200 : board.columns === 80 ? 225 : 250;
  const borderLeft = board.columns === 80 ? 32 : 16;
  const borderTop = 12;
  return {
    width: activeWidth + borderLeft * 2,
    height: textLines + borderTop * 2,
    activeWidth,
    activeHeight: textLines,
    borderLeft,
    borderTop,
    pixelAspectX: (4 / 3) * textLines / activeWidth,
  };
}

/** A monitor's lit and unlit phosphor, as little-endian RGBA. */
export interface PetPhosphor { readonly ink: number; readonly paper: number }

/** The blue-white tube of the first PETs, and the green one of the rest. */
export const PET_WHITE_PHOSPHOR: PetPhosphor = { ink: 0xFFFFF0DC >>> 0, paper: 0xFF161210 >>> 0 };
export const PET_GREEN_PHOSPHOR: PetPhosphor = { ink: 0xFF78FF5A >>> 0, paper: 0xFF0C180A >>> 0 };
/** Either unlit on a flat panel, which has no tube face to look grey or green. */
export const PET_FLAT_PAPER = 0xFF000000 >>> 0;
