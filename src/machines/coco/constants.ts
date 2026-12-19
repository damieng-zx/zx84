/** TRS-80 Color Computer (CoCo 1/2) hardware constants. */

/** The 14.31818 MHz master crystal (four times the NTSC colour burst). */
export const COCO_MASTER_CLOCK = 14_318_180;

/** The 6809E at the SAM's slow rate: the master clock divided by 16. */
export const COCO_CPU_CLOCK = COCO_MASTER_CLOCK / 16;

/** An NTSC line is 228 VDG clocks of 3.58 MHz, which is 912 master ticks or
 *  57 slow CPU cycles; a field is 262 lines. */
export const COCO_CYCLES_PER_LINE = 57;
export const COCO_LINES_PER_FRAME = 262;
export const COCO_TSTATES_PER_FRAME = COCO_CYCLES_PER_LINE * COCO_LINES_PER_FRAME;
/** Field rate the frame loop is paced at (about 59.92 Hz). */
export const COCO_FRAME_HZ = COCO_CPU_CLOCK / COCO_TSTATES_PER_FRAME;

/** The frame loop counts time in SAM half-cycles of 8 master ticks
 *  (1.79 MHz), because the CPU's cycle length follows the SAM's rate bits
 *  and the address it touches: a slow cycle is 2 half-cycles, a fast one 1.
 *  The raster and the audio mixer run on this clock. */
export const COCO_CLOCK_HZ = COCO_MASTER_CLOCK / 8;
export const COCO_CLOCK_PER_SLOW_CYCLE = 2;
export const COCO_CLOCK_PER_LINE = COCO_CYCLES_PER_LINE * COCO_CLOCK_PER_SLOW_CYCLE;
export const COCO_CLOCK_PER_FRAME = COCO_CLOCK_PER_LINE * COCO_LINES_PER_FRAME;

/** The frame loop's line 0 is the first active line; lines 0-191 are the
 *  active field. FS (field sync, PIA 0 CB1) goes low after the last active
 *  line and comes back high 32 lines later. UNVERIFIED: the FS window is the
 *  one the Atom port uses for the same chip; check it against the MC6847
 *  datasheet's field timing. */
export const COCO_ACTIVE_LINES = 192;
export const COCO_FS_LOW_LINE = 192;
export const COCO_FS_HIGH_LINE = 224;
/** HS (PIA 0 CA1) is low for the first few cycles of each line: the 6847's
 *  4.5 us horizontal sync pulse is about 4 slow CPU cycles (8 half-cycles). */
export const COCO_HS_LOW_CLOCKS = 8;

/** The 6847's active field and the bordered buffer around it. */
export const COCO_ACTIVE_WIDTH = 256;
export const COCO_ACTIVE_HEIGHT = 192;
export const COCO_BORDER_LEFT = 32;
export const COCO_BORDER_TOP = 24;
export const COCO_SCREEN_WIDTH = COCO_ACTIVE_WIDTH + COCO_BORDER_LEFT * 2;
export const COCO_SCREEN_HEIGHT = COCO_ACTIVE_HEIGHT + COCO_BORDER_TOP * 2;
/** A 256x192 picture on a 4:3 display: square pixels. */
export const COCO_PIXEL_ASPECT_X = 1;

/** Text screen geometry: 32 columns by 16 rows of 8x12 cells. */
export const COCO_TEXT_COLS = 32;
export const COCO_TEXT_ROWS = 16;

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
