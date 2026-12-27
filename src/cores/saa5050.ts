/**
 * Mullard SAA5050 teletext character generator (Mode 7).
 *
 * A commodity teletext chip: it turns a stream of 7-bit display bytes into
 * character cells with alpha or mosaic glyphs. Control codes (0x00-0x1F)
 * update the foreground/background colour and select alpha vs mosaic, with the
 * state carrying left-to-right within a row; every row starts afresh as steady
 * white alpha on black. Only whether a row is the lower half of a double-height
 * pair carries over from the row above.
 *
 * The control-code rules are those of ETS 300 706 section 12.2 (table 26),
 * which standardised what the SAA5050 does.
 *
 * The chip's native cell is 6 dots x 10 lines. The BBC's video hardware
 * doubles this to 12 x 20, and the SAA5050 rounds diagonal lines by inserting
 * half-dots, so this core emits the final 12 x 20 bitmap (bit 0 = leftmost
 * column). The owning machine reads the display bytes (via the 6845's MA) and
 * calls `renderRow`; the chip never touches memory.
 */

import { SAA5050_FONT, SAA5050_GLYPH_ROWS } from './saa5050-font.ts';

/** One rendered teletext cell: 20 scanline rows at the doubled resolution,
 *  each a 12-bit pixel pattern (bit 0 = leftmost column). */
export interface Saa5050Cell {
  readonly pixels: Uint16Array;
  fg: number;
  bg: number;
}

export function createSaa5050Cells(count: number): Saa5050Cell[] {
  return Array.from(
    { length: count },
    () => ({ pixels: new Uint16Array(20), fg: 7, bg: 0 }),
  );
}

/** A mosaic's three block rows as [first, end) lines of the 10-line cell. A
 *  separated block loses its bottom line and its left dot. */
const BLOCK_ROWS = [[0, 3], [3, 7], [7, 10]] as const;
/** Mosaic code bits for the left and right block of each row: bits 0-4 and 6.
 *  Bit 5 is always set in a mosaic code (0x20-0x3F, 0x60-0x7F). */
const BLOCK_BITS = [[0x01, 0x02], [0x04, 0x08], [0x10, 0x40]] as const;

export class Saa5050 {
  private fg = 7;
  private bg = 0;
  private graphics = false;
  private separated = false;
  private concealed = false;
  private double = false;
  private hold = false;
  /** The mosaic that hold graphics shows in place of a control code, in the
   *  contiguous or separated form it was first drawn in. */
  private heldCode = 0x20;
  private heldSeparated = false;
  /** The next row is the lower half of a double-height pair. */
  private lowerRow = false;
  /** The glyph being drawn, before double height stretches it. */
  private readonly glyph = new Uint16Array(20);

  /** Start of a field. */
  reset(): void {
    this.startRow();
    this.lowerRow = false;
  }

  /** The attributes every display row starts with. */
  private startRow(): void {
    this.fg = 7;
    this.bg = 0;
    this.graphics = false;
    this.separated = false;
    this.concealed = false;
    this.double = false;
    this.hold = false;
    this.heldCode = 0x20;
  }

  /** Expand a 5-bit glyph row to the doubled 10-bit pattern (bit 0 = left). */
  private static expand5(v: number): number {
    let c = 0;
    for (let i = 0; i < 5; i++) if (v & (1 << i)) c |= 3 << (2 * i);
    return c;
  }

  /** SAA5050 character rounding: where diagonal neighbours meet, fill the
   *  intervening half-dot (operates on two doubled rows). Adapted from MAME's
   *  saa5050.cpp (BSD-3-Clause; see THIRD_PARTY.md). */
  static characterRounding(a: number, b: number): number {
    return a | ((a >> 1) & b & ~(b >> 1)) | ((a << 1) & b & ~(b << 1));
  }

  /** The codes that act on their own cell. */
  private applySetAt(c: number): void {
    switch (c) {
      case 0x0C: this.double = false; break;             // normal height
      case 0x18: this.concealed = true; break;           // conceal
      case 0x19: this.separated = false; break;          // contiguous mosaics
      case 0x1A: this.separated = true; break;           // separated mosaics
      case 0x1C: this.bg = 0; break;                     // black background
      case 0x1D: this.bg = this.fg; break;               // new background
      case 0x1E: this.hold = true; break;                // hold mosaics
    }
  }

  /** The codes that act from the next cell on. 0x00 and 0x10 do nothing (the
   *  chip has no black foreground); flash and box are not drawn. */
  private applySetAfter(c: number): void {
    if ((c & 0x08) === 0) {
      if ((c & 0x07) === 0) return;
      this.fg = c & 0x07;                                // alpha or mosaic colour
      this.graphics = (c & 0x10) !== 0;
      this.concealed = false;
      if (!this.graphics) this.heldCode = 0x20;
    } else if (c === 0x0D) {
      this.double = true;                                // double height
    } else if (c === 0x1F) {
      this.hold = false;                                 // release mosaics
    }
  }

  /** Alpha glyph: the 5x9 shape under a blank first line, doubled and
   *  diagonally rounded to 12x20. */
  private alpha(code: number, pixels: Uint16Array): void {
    const base = (code - 0x20) * SAA5050_GLYPH_ROWS;
    const row = (r: number): number =>
      (r >= 0 && r < SAA5050_GLYPH_ROWS) ? (SAA5050_FONT[base + r] & 0x1F) : 0;
    for (let ra = 0; ra < 20; ra++) {
      const a = Saa5050.expand5(row((ra >> 1) - 1));
      const b = Saa5050.expand5(row(((ra + ((ra & 1) ? 1 : -1)) >> 1) - 1));
      pixels[ra] = Saa5050.characterRounding(a, b) & 0xFFF;
    }
  }

  /** 2x3 mosaic of 3-dot-wide blocks, 3, 4 and 3 lines tall. */
  private mosaic(code: number, pixels: Uint16Array, separated: boolean): void {
    // Doubled dots, bit 0 = left: three dots a block, or its right-hand two.
    const left = separated ? 0x03C : 0x03F;
    const right = separated ? 0xF00 : 0xFC0;
    for (let by = 0; by < 3; by++) {
      const [y0, y1] = BLOCK_ROWS[by];
      const [leftBit, rightBit] = BLOCK_BITS[by];
      const lit = ((code & leftBit) ? left : 0) | ((code & rightBit) ? right : 0);
      for (let y = y0; y < y1; y++) {
        const row = separated && y === y1 - 1 ? 0 : lit;
        pixels[y * 2] = row;
        pixels[y * 2 + 1] = row;
      }
    }
  }

  /**
   * Decode one teletext row of `count` display bytes into `out`. The cell array
   * (and its pixel buffers) is preallocated by the machine and reused.
   *
   * Any double-height cell makes the row below the lower half of a pair. That
   * row is decoded from its own codes, which is why BBC programs print a
   * double-height line twice: its double-height cells show the bottom half of
   * their own characters, and its normal-height cells show only background.
   */
  renderRow(chars: Uint8Array, count: number, out: Saa5050Cell[]): void {
    this.startRow();
    const lower = this.lowerRow;
    let anyDouble = false;
    for (let i = 0; i < count; i++) {
      const c = chars[i] & 0x7F;
      const cell = out[i];
      const control = c < 0x20;
      let code = c;
      let separated = this.separated;
      cell.fg = this.fg;
      if (control) {
        // A control code shows the held mosaic, or a space. Outside hold, or
        // where it changes the height, it also clears the held mosaic.
        const resized = c === 0x0C ? this.double : c === 0x0D && !this.double;
        this.applySetAt(c);
        if (!this.hold || resized) this.heldCode = 0x20;
        code = this.heldCode;
        separated = this.heldSeparated;
        if (c === 0x0D) anyDouble = true;
      } else if (this.graphics && (c & 0x20) !== 0) {
        this.heldCode = c;
        this.heldSeparated = separated;
      }
      cell.bg = this.bg;
      if (code === 0x20 || this.concealed || (lower && !this.double)) cell.pixels.fill(0);
      else this.draw(code, separated, lower, cell.pixels);
      if (control) this.applySetAfter(c);
    }
    this.lowerRow = anyDouble && !lower;
  }

  /** Draw a character at the current height: normal, or the upper or lower half
   *  of double height, each glyph line shown twice. */
  private draw(code: number, separated: boolean, lower: boolean, pixels: Uint16Array): void {
    const glyph = this.double ? this.glyph : pixels;
    // In graphics mode the codes 0x40-0x5F are still the capitals.
    if (this.graphics && (code & 0x20) !== 0) this.mosaic(code, glyph, separated);
    else this.alpha(code, glyph);
    if (!this.double) return;
    const first = lower ? 10 : 0;
    for (let ra = 0; ra < 20; ra++) pixels[ra] = glyph[first + (ra >> 1)];
  }
}
