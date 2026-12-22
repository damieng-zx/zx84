import {
  SAM_MASTER_CLOCK as COCO_MASTER_CLOCK,
  SAM_CPU_CLOCK as COCO_CPU_CLOCK,
  SAM_CYCLES_PER_LINE as COCO_CYCLES_PER_LINE,
  SAM_CLOCK_HZ as COCO_CLOCK_HZ,
  SAM_CLOCK_PER_SLOW_CYCLE as COCO_CLOCK_PER_SLOW_CYCLE,
  SAM_CLOCK_PER_LINE as COCO_CLOCK_PER_LINE,
  SAM_ACTIVE_LINES as COCO_ACTIVE_LINES,
  SAM_HS_LOW_CLOCKS as COCO_HS_LOW_CLOCKS,
  SAM_ACTIVE_WIDTH as COCO_ACTIVE_WIDTH,
  SAM_ACTIVE_HEIGHT as COCO_ACTIVE_HEIGHT,
  SAM_BORDER_LEFT as COCO_BORDER_LEFT,
  SAM_BORDER_TOP as COCO_BORDER_TOP,
  SAM_SCREEN_WIDTH as COCO_SCREEN_WIDTH,
  SAM_SCREEN_HEIGHT as COCO_SCREEN_HEIGHT,
  SAM_PIXEL_ASPECT_X as COCO_PIXEL_ASPECT_X,
  SAM_TEXT_COLS as COCO_TEXT_COLS,
  SAM_TEXT_ROWS as COCO_TEXT_ROWS,
} from '@/machines/shared/sam/constants.ts';

export {
  COCO_MASTER_CLOCK, COCO_CPU_CLOCK, COCO_CYCLES_PER_LINE, COCO_CLOCK_HZ,
  COCO_CLOCK_PER_SLOW_CYCLE, COCO_CLOCK_PER_LINE, COCO_ACTIVE_LINES, COCO_HS_LOW_CLOCKS,
  COCO_ACTIVE_WIDTH, COCO_ACTIVE_HEIGHT, COCO_BORDER_LEFT, COCO_BORDER_TOP,
  COCO_SCREEN_WIDTH, COCO_SCREEN_HEIGHT, COCO_PIXEL_ASPECT_X, COCO_TEXT_COLS, COCO_TEXT_ROWS,
};

/** NTSC field. Line zero starts the active picture. */
export const COCO_LINES_PER_FRAME = 262;
export const COCO_TSTATES_PER_FRAME = COCO_CYCLES_PER_LINE * COCO_LINES_PER_FRAME;
export const COCO_FRAME_HZ = COCO_CPU_CLOCK / COCO_TSTATES_PER_FRAME;
export const COCO_CLOCK_PER_FRAME = COCO_CLOCK_PER_LINE * COCO_LINES_PER_FRAME;
export const COCO_FS_LOW_LINE = 192;
export const COCO_FS_HIGH_LINE = 224;

/** ROM sockets: Extended Color BASIC, Color BASIC, and the cartridge port. */
export const COCO_EXTBASIC_BASE = 0x8000;
export const COCO_BASIC_BASE = 0xA000;
export const COCO_CART_BASE = 0xC000;
export const COCO_ROM_CHIP_SIZE = 0x2000;

// ── Color Computer 3 ─────────────────────────────────────────────────────

/** The GIME's field is 263 lines, one more than the 6847's, of the same 114
 *  half-cycles. Line 0 of the frame loop is the first line of the top border:
 *  top border, body and bottom border are always 244 lines together, then
 *  field sync (PIA 0 CB1) is low for the 6 lines of vertical retrace and 13
 *  lines of blanking follow. */
export const COCO3_LINES_PER_FRAME = 263;
export const COCO3_CLOCK_PER_FRAME = COCO_CLOCK_PER_LINE * COCO3_LINES_PER_FRAME;
export const COCO3_TSTATES_PER_FRAME = COCO_CYCLES_PER_LINE * COCO3_LINES_PER_FRAME;
export const COCO3_FRAME_HZ = COCO_CPU_CLOCK / COCO3_TSTATES_PER_FRAME;
export const COCO3_VISIBLE_LINES = 244;
export const COCO3_FS_LOW_LINE = 244;
export const COCO3_FS_HIGH_LINE = 250;

/** The frame buffer: 160 colour clocks of 4 pixels across the widest body
 *  (640) with 64 pixels of border each side; a 128-clock body (512, and every
 *  CoCo 1/2 mode, whose pixels are 2 wide) has 128. The pixels are half as
 *  wide as they are tall. */
export const COCO3_SCREEN_WIDTH = 768;
export const COCO3_SCREEN_HEIGHT = COCO3_VISIBLE_LINES;
export const COCO3_ACTIVE_WIDTH = 640;
export const COCO3_BORDER_LEFT = 64;
export const COCO3_NARROW_BORDER_LEFT = 128;
/** The 192-line body's top border. */
export const COCO3_BORDER_TOP = 25;
export const COCO3_PIXEL_ASPECT_X = 0.5;
