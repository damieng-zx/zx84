/**
 * The Thomson 8-bit raster. The 6809E runs at 1 MHz and the gate array fetches
 * one 8-pixel cell per CPU cycle, so every length here is in CPU cycles.
 */

export const THOMSON_CPU_CLOCK = 1_000_000;

export const CYCLES_PER_LINE = 64;
export const LINES_PER_FRAME = 312;
/** 19,968 cycles: 50.08 Hz. */
export const CYCLES_PER_FRAME = CYCLES_PER_LINE * LINES_PER_FRAME;

/** The picture: 40 cells by 200 lines. */
export const ACTIVE_CELLS = 40;
export const ACTIVE_LINES = 200;

/** The border the monitor shows, from the blanking signal in Thomson's service
 *  manual (figure 5). Blanking comes and goes half-way through a cell. */
export const BORDER_LEFT_CELLS = 5.5;
export const BORDER_RIGHT_CELLS = 6.5;
export const BORDER_TOP = 41;
export const BORDER_BOTTOM = 46;

/**
 * Lines from the start of our frame, which is the start of frame sync, to the
 * first picture line. The manuals of both machines put frame sync at line 248 of
 * 312 counted from the first picture line (docs/plans/thomson.md, section 4). The
 * MO5's 50 Hz interrupt comes with it.
 */
export const FIRST_ACTIVE_LINE = 64;

/** How long the 50 Hz pulse stays high: 0.7 RC for the 74LS221 that makes it,
 *  with its 10K resistor and 47 nF capacitor. */
export const FRAME_PULSE_CYCLES = 329;

/** The PIA register (its own order: data A, control A, data B, control B) at an
 *  address. Both machines cross the register selects, so that the two data
 *  registers come first and then the two control registers. */
export const crossedPiaRegister = (addr: number): number => ((addr & 1) << 1) | ((addr >> 1) & 1);

export const CELL_PIXELS = 8;
export const ACTIVE_WIDTH = ACTIVE_CELLS * CELL_PIXELS;
export const BORDER_LEFT = BORDER_LEFT_CELLS * CELL_PIXELS;
export const BORDER_RIGHT = BORDER_RIGHT_CELLS * CELL_PIXELS;
export const SCREEN_WIDTH = BORDER_LEFT + ACTIVE_WIDTH + BORDER_RIGHT;
export const SCREEN_HEIGHT = BORDER_TOP + ACTIVE_LINES + BORDER_BOTTOM;

/** 8 million pixels a second against the 7.375 million of a square pixel on a
 *  625-line set showing 312 lines. */
export const PIXEL_ASPECT_X = 7.375 / 8;
