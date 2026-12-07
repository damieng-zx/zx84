/**
 * TRS-80 hardware constants. The Model I's come first; the Model III's follow
 * (variants.ts gathers each model's set).
 *
 * Timing is the TRS-80 Micro Computer Technical Reference Handbook's (2nd ed.,
 * 1982): a 10.6445 MHz crystal, divided by 6 for the Z80; 15.840 kHz lines and
 * 60 Hz fields of 264 lines, 192 of them visible. A line is 672 dot clocks, so
 * the CPU gets 672 / 6 = 112 T-states a line and 264 × 112 = 29568 a field.
 *
 * The picture is 64 characters of 6 dots by 16 rows of 12 lines: 384 × 192.
 */

/** Z80 clock (Hz): 10.6445 MHz ÷ 6. */
export const TRS80_M1_CPU_CLOCK = 10_644_500 / 6;

/** T-states per scanline (672 dot clocks ÷ 6). */
export const TRS80_M1_T_PER_LINE = 112;

/** Scanlines per field (60 Hz). */
export const TRS80_M1_LINES_PER_FRAME = 264;

/** T-states per field. */
export const TRS80_M1_T_PER_FRAME = TRS80_M1_T_PER_LINE * TRS80_M1_LINES_PER_FRAME;

/** Character cell: 6 dots wide, 12 scanlines tall. */
export const TRS80_CELL_WIDTH = 6;
export const TRS80_CELL_HEIGHT = 12;

/** Text grid: 64 × 16 (32 × 16 with double-width characters). */
export const TRS80_COLS = 64;
export const TRS80_ROWS = 16;

/** Active display: 384 × 192. */
export const TRS80_ACTIVE_WIDTH = TRS80_COLS * TRS80_CELL_WIDTH;
export const TRS80_ACTIVE_HEIGHT = TRS80_ROWS * TRS80_CELL_HEIGHT;

/** Border padding around the active area. */
export const TRS80_BORDER_LEFT = 32;
export const TRS80_BORDER_TOP = 24;

/** Output RGBA buffer geometry (active area + border). */
export const TRS80_SCREEN_WIDTH = TRS80_ACTIVE_WIDTH + TRS80_BORDER_LEFT * 2;
export const TRS80_SCREEN_HEIGHT = TRS80_ACTIVE_HEIGHT + TRS80_BORDER_TOP * 2;

/** The 384 × 192 picture shown at 4:3, so a dot is narrower than it is tall. */
export const TRS80_PIXEL_ASPECT_X = (TRS80_ACTIVE_HEIGHT * 4 / 3) / TRS80_ACTIVE_WIDTH;

/** Level II BASIC: three 4K ROMs at 0x0000-0x2FFF. */
export const TRS80_M1_ROM_SIZE = 0x3000;
/** The Model I character generator (Z29, MCM6670P): 128 glyphs × 8 rows. */
export const MCM6670P_SIZE = 0x400;

/** Memory-mapped devices. */
export const TRS80_KEYBOARD_BASE = 0x3800;
export const TRS80_VIDEO_BASE = 0x3C00;
export const TRS80_RAM_BASE = 0x4000;

/** RAM in the keyboard unit: 16K (4000-7FFF). The 4K board and the Expansion
 *  Interface's extra 32K come with the Hardware pane (plan phases 3-4). */
export const TRS80_M1_RAM_SIZE = 0x4000;
/** RAM with the Expansion Interface and its 32K fitted: 16K + 32K, to 0xFFFF. */
export const TRS80_EI_RAM_SIZE = 0xC000;
/** The Expansion Interface's registers (see expansion.ts). */
export const TRS80_EI_BASE = 0x37E0;
export const TRS80_EI_END = 0x37F0;

// ── Model III ────────────────────────────────────────────────────────────
//
// Model III Technical Reference Manual: a 10.1376 MHz crystal divided by 5
// for the Z80. The video keeps the Model I's 15.840 kHz line (640 dot clocks
// at 10.1376 MHz, 512 of them the picture: 64 cells of 8 dots) and 264-line
// 60 Hz fields, so the CPU gets 640 / 5 = 128 T-states a line.

/** Z80 clock (Hz): 10.1376 MHz ÷ 5. */
export const TRS80_M3_CPU_CLOCK = 10_137_600 / 5;
/** T-states per scanline (640 dot clocks ÷ 5). */
export const TRS80_M3_T_PER_LINE = 128;
export const TRS80_M3_LINES_PER_FRAME = 264;
export const TRS80_M3_T_PER_FRAME = TRS80_M3_T_PER_LINE * TRS80_M3_LINES_PER_FRAME;
/** Character cell: 8 dots wide, 12 scanlines tall. */
export const TRS80_M3_CELL_WIDTH = 8;
/** ROM A, B and C: 14K at 0x0000-0x37FF. */
export const TRS80_M3_ROM_SIZE = 0x3800;
/** The Model III character generator (MCM68A316E, part 8044316): 256 glyphs × 8 rows. */
export const TRS80_M3_CHARGEN_SIZE = 0x800;
/** RAM fitted: 48K, 4000-FFFF. */
export const TRS80_M3_RAM_SIZE = 0xC000;
