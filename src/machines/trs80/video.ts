/**
 * TRS-80 Model I video: 1K of video RAM at 0x3C00 shown as 64 × 16 characters
 * (or 32 × 16 double-width), 6 dots × 12 lines a cell.
 *
 * Seven-bit video RAM. A stock Model I fits only seven RAM chips (D0-D5 and
 * D7). Bit 6 is not stored: NOR gate Z30 makes it from bits 5 and 7, so it is
 * 1 exactly when both are 0 (Technical Reference Handbook). That is why a
 * stock machine cannot show lower case: 0x61 'a' is stored as 0x21 '!'. The
 * CPU reads the made-up bit back too, which is how software tests for the
 * lowercase modification. `storeVideoByte` applies the rule on the way in.
 *
 * Codes with bit 7 set are block graphics: each cell is 2 × 3 blocks of
 * 3 dots × 4 lines, bit 0 the upper left, bit 1 upper right, bit 2 middle
 * left, bit 3 middle right, bit 4 lower left, bit 5 lower right. Bit 6 plays
 * no part, so 0xC0-0xFF draw as 0x80-0xBF.
 *
 * Text comes from the character generator (Z29, an MCM6670P): 128 glyphs of
 * 8 rows, a 5 × 7 matrix under a blank top row. The ROM image fetched after
 * the Level II ROM is that chip; with a bare 12K ROM the glyphs fall back to
 * a stand-in, the MC6847's internal 5 × 7 set. See `Trs80Font`.
 */

import { MC6847_FONT } from '@/cores/mc6847-font.ts';
import {
  TRS80_BORDER_LEFT, TRS80_BORDER_TOP, TRS80_CELL_HEIGHT, TRS80_CELL_WIDTH,
  TRS80_COLS, TRS80_SCREEN_WIDTH, MCM6670P_SIZE,
} from './constants.ts';

/** The byte a stock Model I's video RAM holds after a CPU write of `val`:
 *  bit 6 is NOT(bit 5 OR bit 7). */
export function storeVideoByte(val: number): number {
  return (val & 0xA0) !== 0 ? val & 0xBF : (val & 0xFF) | 0x40;
}

/** Little-endian RGBA: white dots on a black ground. */
export const TRS80_INK = 0xffffffff;
export const TRS80_PAPER = 0xff000000;

/**
 * Glyph rows for the 128 character-generator codes: 12 row bytes each, one
 * per scanline of the cell, dots in bits 7 → 2 (6 dots, the leftmost in
 * bit 7).
 *
 * The MCM6670P holds 8 rows a glyph, the 6 dot columns right-aligned in each
 * byte (bit 5 the leftmost). Its three row inputs take the cell's line count,
 * so lines 0-7 show ROM rows 0-7 and lines 8-11 are blank: the gap between
 * text rows.
 */
export class Trs80Font {
  readonly rows = new Uint8Array(128 * TRS80_CELL_HEIGHT);
  /** Whether a real character-generator dump is fitted. */
  real = false;

  constructor() { this.useStandIn(); }

  /** Fit a dump of the MCM6670P (1K). Anything else keeps the stand-in. */
  useRom(data: Uint8Array): boolean {
    if (data.length !== MCM6670P_SIZE) return false;
    this.rows.fill(0);
    for (let code = 0; code < 128; code++) {
      for (let line = 0; line < 8; line++) {
        this.rows[code * TRS80_CELL_HEIGHT + line] = (data[code * 8 + line] & 0x3F) << 2;
      }
    }
    this.real = true;
    return true;
  }

  /** The MC6847's 5 × 7 set stands in for codes 0x20-0x5F; the rest are blank. */
  useStandIn(): void {
    this.rows.fill(0);
    // MC6847 index: 0-31 are 0x40-0x5F (@A-Z…), 32-63 are 0x20-0x3F, so the
    // index is the code's low six bits. Its five glyph columns sit in bits
    // 5-1; one place left puts them in dots 1-5, dot 0 the gap.
    for (let code = 0x20; code < 0x60; code++) {
      const src = (code & 0x3F) * 12;
      const dst = code * TRS80_CELL_HEIGHT;
      for (let line = 0; line < TRS80_CELL_HEIGHT; line++) {
        this.rows[dst + line] = (MC6847_FONT[src + line] << 1) & 0xFC;
      }
    }
    // The MC6847 draws 0x5F as a left arrow; Level II's cursor is 0x5F and
    // shows as an underline, so the stand-in draws an underscore there.
    const underscore = 0x5F * TRS80_CELL_HEIGHT;
    this.rows.fill(0, underscore, underscore + TRS80_CELL_HEIGHT);
    this.rows[underscore + 9] = 0x7C;
    this.real = false;
  }

  /** Row byte for `code` (its low seven bits address the character
   *  generator; on a stock machine the bit-6 rule keeps them in 0x20-0x5F)
   *  at cell line `line`. */
  row(code: number, line: number): number {
    return this.rows[(code & 0x7F) * TRS80_CELL_HEIGHT + line];
  }
}

/** Dots of a block-graphics cell at cell line `line`, in bits 7 → 2. */
export function graphicsRow(code: number, line: number): number {
  const pair = (code >> ((line >> 2) * 2)) & 3;   // lines 0-3, 4-7, 8-11
  return ((pair & 1) ? 0xE0 : 0) | ((pair & 2) ? 0x1C : 0);
}

/**
 * Draw one 12-line character row of the screen into `pixels` (the full
 * bordered buffer). `wide` is the 32-column mode: dots twice as wide, only
 * the even video RAM addresses shown.
 */
export function renderTextRow(
  pixels: Uint32Array, vram: Uint8Array, font: Trs80Font, textRow: number, wide: boolean,
): void {
  const base = textRow * TRS80_COLS;
  const step = wide ? 2 : 1;
  const dotWidth = wide ? 2 : 1;
  for (let line = 0; line < TRS80_CELL_HEIGHT; line++) {
    let out = (TRS80_BORDER_TOP + textRow * TRS80_CELL_HEIGHT + line) * TRS80_SCREEN_WIDTH + TRS80_BORDER_LEFT;
    for (let col = 0; col < TRS80_COLS; col += step) {
      const code = vram[base + col];
      const dots = (code & 0x80) ? graphicsRow(code, line) : font.row(code, line);
      for (let d = 0; d < TRS80_CELL_WIDTH; d++) {
        const colour = (dots & (0x80 >> d)) ? TRS80_INK : TRS80_PAPER;
        for (let k = 0; k < dotWidth; k++) pixels[out++] = colour;
      }
    }
  }
}
