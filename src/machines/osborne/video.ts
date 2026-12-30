/**
 * Osborne 1 video: a 52 × 24 window on a page of 128 × 32 characters at
 * F000-FFFF, white on black, in TTL (sheets 5 and 6 of the schematic).
 *
 * The window is moved by the video PIA:
 *
 *   PA7-PA1  the column counter's preload. It loads at the start of the 12
 *            characters of horizontal blanking, 11 of which have gone by when
 *            the first visible column is fetched, so that column is
 *            (PA >> 1) + 11, modulo 128. The ROM writes EA for column 0.
 *   PB4-PB0  the first row, latched at the top of the frame.
 *
 * The page wraps in both directions. A character code is 7 bits, with 00-1F
 * block graphics; bit 7 draws a full-width underline on line 9 of the cell. The
 * dim chip gives each cell normal or reduced brightness.
 */

import {
  OSB_BORDER_LEFT, OSB_BORDER_TOP, OSB_CELL_HEIGHT, OSB_CELL_WIDTH, OSB_CHARGEN_SIZE, OSB_COLS,
  OSB_PAGE_COLS, OSB_PAGE_ROWS, OSB_SCREEN_WIDTH,
} from './constants.ts';

/** Little-endian RGBA. The dim level is an estimate: the schematic mixes DIM*
 *  into the video through resistors, but not to a level it states. */
export const OSB_PAPER = 0xff000000;
export const OSB_DIM_INK = 0xff999999;
export const OSB_INK = 0xffffffff;

const BLANKING_COLS = 11;

/** The first column the window shows, for a value on the PIA's port A. */
export function firstColumn(portA: number): number {
  return ((portA >> 1) + BLANKING_COLS) % OSB_PAGE_COLS;
}

/** The first row the window shows, for a value on port B. */
export function firstRow(portB: number): number {
  return portB & (OSB_PAGE_ROWS - 1);
}

/**
 * The character generator, a 2716 addressed by the cell line then the code:
 * (line << 7) | code. Lines 10-15 are never shown. With no dump fitted every
 * cell is a solid block, so that something is seen.
 */
export class OsborneFont {
  rows = new Uint8Array(OSB_CHARGEN_SIZE).fill(0x7E);
  real = false;

  useRom(data: Uint8Array): boolean {
    if (data.length !== OSB_CHARGEN_SIZE) return false;
    this.rows = data.slice();
    this.real = true;
    return true;
  }
}

/** Draw one scan line of the window (0-239) into the bordered buffer. */
export function renderLine(
  pixels: Uint32Array, vram: Uint8Array, dim: Uint8Array, font: OsborneFont,
  line: number, startCol: number, startRow: number,
): void {
  const row = (startRow + Math.floor(line / OSB_CELL_HEIGHT)) % OSB_PAGE_ROWS;
  const cellLine = line % OSB_CELL_HEIGHT;
  const base = row * OSB_PAGE_COLS;
  const glyphs = cellLine * 0x80;
  const underline = cellLine === OSB_CELL_HEIGHT - 1;
  let out = (OSB_BORDER_TOP + line) * OSB_SCREEN_WIDTH + OSB_BORDER_LEFT;
  for (let i = 0; i < OSB_COLS; i++) {
    const at = base + (startCol + i) % OSB_PAGE_COLS;
    const code = vram[at];
    const dots = underline && (code & 0x80) !== 0 ? 0xFF : font.rows[glyphs | (code & 0x7F)];
    const ink = (dim[at] & 0x80) !== 0 ? OSB_INK : OSB_DIM_INK;
    for (let d = 0; d < OSB_CELL_WIDTH; d++) pixels[out++] = (dots & (0x80 >> d)) !== 0 ? ink : OSB_PAPER;
  }
}
