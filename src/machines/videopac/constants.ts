/**
 * Clocks and picture geometry of the Videopac family.
 *
 * The CPU and the video chip run from one crystal, so one machine cycle of the
 * 8048 is a whole number of the video chip's half-dots, and half-dots are the
 * time base here:
 *
 *              crystal        8048 clock     half-dots a second   per CPU cycle
 *   G7000      17.734476 MHz  ÷ 3 (÷ 15)     crystal × 2 ÷ 5      18
 *   Odyssey²   7.15909 MHz    × ¾ (÷ 15)     crystal              20
 *
 * The G7400 has two crystals, 5.911 MHz for the 8048 and 8.867 MHz for its two
 * video chips. A cycle is 18.001 half-dots, so the G7000's timing serves for it.
 *
 * A line is 456 half-dots on an 8245 and 455 on an 8244. Either chip makes 263
 * lines; the G7000's board adds 50 (`pal-board.ts`).
 */

export interface VideopacTiming {
  readonly ntsc: boolean;
  /** 8048 machine cycles a second. */
  readonly cpuHz: number;
  readonly halfDotsPerCycle: number;
  readonly halfDotsPerLine: number;
  readonly linesPerFrame: number;
  /** Half-dots in a frame. */
  readonly frame: number;
  readonly frameHz: number;
}

function timing(ntsc: boolean, halfDotHz: number, perCycle: number, perLine: number, lines: number): VideopacTiming {
  const frame = perLine * lines;
  return {
    ntsc, cpuHz: halfDotHz / perCycle, halfDotsPerCycle: perCycle, halfDotsPerLine: perLine,
    linesPerFrame: lines, frame, frameHz: halfDotHz / frame,
  };
}

/** Lines the 8244 and the 8245 count for themselves. */
export const VDC_LINES = 263;
/** Lines the G7000's board counts with the 8245 in slave mode. */
export const PAL_BOARD_LINES = 50;

export const PAL_TIMING = timing(false, 17_734_476 * 2 / 5, 18, 456, VDC_LINES + PAL_BOARD_LINES);
export const NTSC_TIMING = timing(true, 7_159_090, 20, 455, VDC_LINES);

/** The picture: what is drawn between one horizontal blanking and the next, on
 *  the lines outside the vertical blanking. */
export const VIDEOPAC_WIDTH = 366;
/** Half-dot of a line where horizontal blanking starts. */
export const HBL_START = VIDEOPAC_WIDTH;
export const PAL_FIRST_LINE = 0;
export const NTSC_FIRST_LINE = 1;
export const LAST_LINE = 242;

export const BIOS_SIZE = 0x400;
export const CHARSET_SIZE = 0x200;

/** The G7400's second picture: 40 × 8 dots on 25 × 10 lines, in half-dots and
 *  lines of the 8245's. It is taller than the 8245's and runs on past its end. */
export const PAGE = { left: 15, top: 5, width: 320, height: 250 } as const;
export const PLUS_LAST_LINE = PAGE.top + PAGE.height - 1;

export interface VideopacScreen {
  readonly width: number;
  readonly height: number;
  readonly pixelAspectX: number;
  readonly activeWidth: number;
  readonly activeHeight: number;
  readonly borderLeft: number;
  readonly borderTop: number;
}

/** The buffer and the part of it a set with its edges cropped shows, centred on
 *  the grid (half-dots 26 to 317, lines 24 to 218). A 4:3 picture is 52 µs by
 *  288 lines on PAL and 52.6 µs by 240 on NTSC. On the G7400 the part to show is
 *  the second picture. */
export function videopacScreen(ntsc: boolean, plus = false): VideopacScreen {
  const firstLine = ntsc ? NTSC_FIRST_LINE : PAL_FIRST_LINE;
  const activeWidth = 320, activeHeight = 208;
  const { cpuHz, halfDotsPerCycle } = ntsc ? NTSC_TIMING : PAL_TIMING;
  const halfDotsAcross = cpuHz * halfDotsPerCycle * (ntsc ? 52.6e-6 : 52e-6);
  const pixelAspectX = (4 / 3) * (ntsc ? 240 : 288) / halfDotsAcross;
  if (plus) {
    return {
      width: VIDEOPAC_WIDTH, height: PLUS_LAST_LINE + 1, pixelAspectX,
      activeWidth: PAGE.width, activeHeight: PAGE.height, borderLeft: PAGE.left, borderTop: PAGE.top,
    };
  }
  return {
    width: VIDEOPAC_WIDTH,
    height: LAST_LINE + 1 - firstLine,
    pixelAspectX,
    activeWidth, activeHeight,
    borderLeft: 172 - activeWidth / 2,
    borderTop: 121 - activeHeight / 2 - firstLine,
  };
}
