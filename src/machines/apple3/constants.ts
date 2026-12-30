/** Apple III hardware constants. */

/** Every rate comes from one 14.31818 MHz crystal. The machine counts the
 *  2 MHz CPU clock (the crystal divided by 7); the 1 MHz clock is every other
 *  tick of it. */
export const APPLE3_TICK_CLOCK = 2_045_454;

/** 65 1 MHz cycles to a line, 262 lines to a frame. */
export const APPLE3_TICKS_PER_LINE = 130;
export const APPLE3_LINES_PER_FRAME = 262;
export const APPLE3_TICKS_PER_FRAME = APPLE3_TICKS_PER_LINE * APPLE3_LINES_PER_FRAME;
/** Lines with picture on them; vertical blanking starts at the next one. */
export const APPLE3_VBL_LINE = 192;
/** The tick of a line at which its first column is fetched: 25 of the 65
 *  cycles are horizontal blanking, and 40 are display. */
export const APPLE3_DISPLAY_TICK = 50;

export const APPLE3_ACTIVE_WIDTH = 560;
export const APPLE3_ACTIVE_HEIGHT = 192;
export const APPLE3_BORDER_LEFT = 64;
export const APPLE3_BORDER_TOP = 24;
export const APPLE3_SCREEN_WIDTH = APPLE3_ACTIVE_WIDTH + APPLE3_BORDER_LEFT * 2;
export const APPLE3_SCREEN_HEIGHT = APPLE3_ACTIVE_HEIGHT + APPLE3_BORDER_TOP * 2;
/** A 560x192 picture shown at 4:3. */
export const APPLE3_PIXEL_ASPECT_X = (APPLE3_ACTIVE_HEIGHT * 4 / 3) / APPLE3_ACTIVE_WIDTH;

/** The boot ROM (341-0031), at $F000-$FFFF. */
export const APPLE3_ROM_SIZE = 0x1000;

/** Environment register ($FFDF) bits. */
export const ENV_1MHZ = 0x80;
export const ENV_IO = 0x40;
export const ENV_VIDEO = 0x20;
export const ENV_RESET = 0x10;
export const ENV_PROTECT = 0x08;
export const ENV_NORMAL_STACK = 0x04;
export const ENV_PRIMARY_ROM = 0x02;
export const ENV_ROM = 0x01;
