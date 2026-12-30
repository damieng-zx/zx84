/**
 * Osborne 1 hardware constants, from the Osborne 1 Technical Manual
 * (2F00153-01, 1982) and its main logic schematic, 1A10063 rev B.
 *
 * One 15.9744 MHz crystal runs everything: divided by 4 it is the Z80's clock,
 * by 2 the dot clock. A line is 64 characters of 8 dots, 52 of them visible, so
 * the CPU gets 256 T-states a line; 260 lines make a frame of exactly 1/60 s.
 */

/** Z80A clock (Hz): 15.9744 MHz ÷ 4. */
export const OSB_CPU_CLOCK = 15_974_400 / 4;
export const OSB_T_PER_LINE = 256;
export const OSB_LINES_PER_FRAME = 260;
export const OSB_T_PER_FRAME = OSB_T_PER_LINE * OSB_LINES_PER_FRAME;

/** Character cell: 8 dots by 10 lines. */
export const OSB_CELL_WIDTH = 8;
export const OSB_CELL_HEIGHT = 10;
/** The window the screen shows. */
export const OSB_COLS = 52;
export const OSB_ROWS = 24;
/** The page of video RAM the window moves over. */
export const OSB_PAGE_COLS = 128;
export const OSB_PAGE_ROWS = 32;

export const OSB_ACTIVE_WIDTH = OSB_COLS * OSB_CELL_WIDTH;
export const OSB_ACTIVE_HEIGHT = OSB_ROWS * OSB_CELL_HEIGHT;
export const OSB_BORDER_LEFT = 32;
export const OSB_BORDER_TOP = 24;
export const OSB_SCREEN_WIDTH = OSB_ACTIVE_WIDTH + OSB_BORDER_LEFT * 2;
export const OSB_SCREEN_HEIGHT = OSB_ACTIVE_HEIGHT + OSB_BORDER_TOP * 2;

/** The manual gives the picture as 3.55 by 2.63 inches, which makes a dot
 *  narrower than it is tall. */
export const OSB_PIXEL_ASPECT_X = (3.55 / OSB_ACTIVE_WIDTH) / (2.63 / OSB_ACTIVE_HEIGHT);

/** The monitor ROM (UD11) and the character generator (UA15). */
export const OSB_ROM_SIZE = 0x1000;
export const OSB_CHARGEN_SIZE = 0x800;

export const OSB_VIDEO_BASE = 0xF000;
/** The top 16K, where BIT 9 switches in the dim chip. */
export const OSB_DIM_BASE = 0xC000;
/** ROM mode: ROM below this, I/O from here to 3FFF. */
export const OSB_IO_BASE = 0x2000;
export const OSB_IO_END = 0x4000;

/** Drives A and B. */
export const OSB_DRIVES = 2;
/** A turn of the disk at 300 rpm, and the index hole's share of it: 4 ms, which
 *  is typical of a 5.25" drive and not a figure from the manual. */
export const OSB_T_PER_TURN = OSB_CPU_CLOCK / 5;
export const OSB_T_PER_INDEX = OSB_CPU_CLOCK / 250;
