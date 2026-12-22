/** MC6883 + MC6847 timebase and display geometry shared by Dragon and CoCo. */

/** The 14.31818 MHz master crystal (four times the NTSC colour burst). */
export const SAM_MASTER_CLOCK = 14_318_180;

/** The 6809E at the SAM's slow rate: the master clock divided by 16. */
export const SAM_CPU_CLOCK = SAM_MASTER_CLOCK / 16;

/** One scanline is 228 colour clocks, or 912 master ticks. */
export const SAM_CYCLES_PER_LINE = 57;

/** The frame loop counts time in SAM half-cycles of 8 master ticks
 *  (1.79 MHz), because the CPU's cycle length follows the SAM's rate bits
 *  and the address it touches: a slow cycle is 2 half-cycles, a fast one 1.
 *  The raster and the audio mixer run on this clock. */
export const SAM_CLOCK_HZ = SAM_MASTER_CLOCK / 8;
export const SAM_CLOCK_PER_SLOW_CYCLE = 2;
export const SAM_CLOCK_PER_LINE = SAM_CYCLES_PER_LINE * SAM_CLOCK_PER_SLOW_CYCLE;

export const SAM_ACTIVE_LINES = 192;
/** HS (PIA 0 CA1) is low for the first few cycles of each line: the 6847's
 *  4.5 us horizontal sync pulse is about 4 slow CPU cycles (8 half-cycles). */
export const SAM_HS_LOW_CLOCKS = 8;

/** The 6847's active field and the bordered buffer around it. */
export const SAM_ACTIVE_WIDTH = 256;
export const SAM_ACTIVE_HEIGHT = 192;
export const SAM_BORDER_LEFT = 32;
export const SAM_BORDER_TOP = 24;
export const SAM_SCREEN_WIDTH = SAM_ACTIVE_WIDTH + SAM_BORDER_LEFT * 2;
export const SAM_SCREEN_HEIGHT = SAM_ACTIVE_HEIGHT + SAM_BORDER_TOP * 2;
/** A 256x192 picture on a 4:3 display: square pixels. */
export const SAM_PIXEL_ASPECT_X = 1;

/** Text screen geometry: 32 columns by 16 rows of 8x12 cells. */
export const SAM_TEXT_COLS = 32;
export const SAM_TEXT_ROWS = 16;
