/**
 * TRS-80 video: 1K of video RAM at 0x3C00 shown as 64 × 16 characters (or
 * 32 × 16 double-width), 12 lines a cell: 6 dots wide on the Model I, 8 on
 * the Model III.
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
 *
 * The Model III stores all eight bits, so it shows lower case. Its character
 * generator (MCM68A316E, Radio Shack part 8044316) has 256 glyphs of 8 rows,
 * 8 dots wide: 0x00-0x7F are the text codes, and video codes 0xC0-0xFF show
 * one of two 64-glyph banks, the special symbols at glyphs 0x80-0xBF or the
 * alternate set at 0xC0-0xFF (the yen sign and katakana), chosen by port 0xEC
 * bit 3. The manual says only "1 enables alternate", but the ROM sets that
 * bit at power-up (its copy of the port, 4210, starts at 0x28), and a US
 * machine starts on the special symbols: so the bit set shows them, and the
 * bit clear the katakana. Codes 0x80-0xBF are block graphics as on the
 * Model I, each block 4 dots wide.
 */

import { MC6847_FONT } from '@/cores/mc6847-font.ts';
import {
  TRS80_BORDER_LEFT, TRS80_BORDER_TOP, TRS80_CELL_HEIGHT, TRS80_CELL_WIDTH,
  TRS80_COLS, TRS80_ROWS, MCM6670P_SIZE, TRS80_M3_CHARGEN_SIZE,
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
 * Glyph rows for the character generator: 12 row bytes a glyph, one per
 * scanline of the cell, the leftmost dot in bit 7 (6 dots in bits 7 → 2 on
 * the Model I, 8 dots on the Model III).
 *
 * Both chips hold 8 rows a glyph. Their row inputs take the cell's line
 * count, so lines 0-7 show ROM rows 0-7 and lines 8-11 are blank: the gap
 * between text rows. The MCM6670P (Model I, 128 glyphs) has its 6 dot
 * columns right-aligned in each byte (bit 5 the leftmost); the Model III's
 * 8044316 (256 glyphs) uses all 8 bits.
 */
export class Trs80Font {
  readonly rows = new Uint8Array(256 * TRS80_CELL_HEIGHT);
  /** Whether a real character-generator dump is fitted. */
  real = false;

  constructor() { this.useStandIn(); }

  /** Fit a dump of the model's character generator: the MCM6670P (1K) by
   *  default, or the Model III's 8044316 (2K) when `size` says so. Anything
   *  else keeps the stand-in. */
  useRom(data: Uint8Array, size = MCM6670P_SIZE): boolean {
    if (data.length !== size || (size !== MCM6670P_SIZE && size !== TRS80_M3_CHARGEN_SIZE)) return false;
    const m3 = size === TRS80_M3_CHARGEN_SIZE;
    this.rows.fill(0);
    for (let code = 0; code < data.length / 8; code++) {
      for (let line = 0; line < 8; line++) {
        const b = data[code * 8 + line];
        this.rows[code * TRS80_CELL_HEIGHT + line] = m3 ? b : (b & 0x3F) << 2;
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

  /** Row byte for glyph `glyph` (0-255) at cell line `line`. */
  glyphRow(glyph: number, line: number): number {
    return this.rows[(glyph & 0xFF) * TRS80_CELL_HEIGHT + line];
  }
}

/** The Model III glyph a video code shows (0x80-0xBF are graphics, not
 *  glyphs); `kana` is the katakana bank (port 0xEC bit 3 clear). */
export function m3Glyph(code: number, kana: boolean): number {
  if (code < 0xC0) return code & 0x7F;
  return (kana ? 0xC0 : 0x80) | (code & 0x3F);
}

/** Dots of a block-graphics cell at cell line `line`, the leftmost in bit 7:
 *  two blocks of 3 dots in a 6-dot cell (Model I), of 4 in an 8-dot one. */
export function graphicsRow(code: number, line: number, cellWidth = TRS80_CELL_WIDTH): number {
  const pair = (code >> ((line >> 2) * 2)) & 3;   // lines 0-3, 4-7, 8-11
  const left = cellWidth === 8 ? 0xF0 : 0xE0;
  const right = cellWidth === 8 ? 0x0F : 0x1C;
  return ((pair & 1) ? left : 0) | ((pair & 2) ? right : 0);
}

/** How a model draws its cells. */
export interface Trs80RowLayout {
  /** 6 (Model I) or 8 (Model III). */
  readonly cellWidth: number;
  /** The bordered frame buffer's width. */
  readonly screenWidth: number;
  /** The Model III's code map (8-bit video RAM, two banks at 0xC0-0xFF). */
  readonly model3: boolean;
}

/**
 * Draw one 12-line character row of the screen into `pixels` (the full
 * bordered buffer). `wide` is the 32-column mode: dots twice as wide, only
 * the even video RAM addresses shown. `kana` is the Model III's katakana
 * bank (port 0xEC bit 3 clear).
 */
export function renderTextRow(
  pixels: Uint32Array, vram: Uint8Array, font: Trs80Font, textRow: number, wide: boolean,
  layout: Trs80RowLayout, kana = false,
): void {
  const base = textRow * TRS80_COLS;
  const step = wide ? 2 : 1;
  const dotWidth = wide ? 2 : 1;
  const { cellWidth, screenWidth, model3 } = layout;
  for (let line = 0; line < TRS80_CELL_HEIGHT; line++) {
    let out = (TRS80_BORDER_TOP + textRow * TRS80_CELL_HEIGHT + line) * screenWidth + TRS80_BORDER_LEFT;
    for (let col = 0; col < TRS80_COLS; col += step) {
      const code = vram[base + col];
      const dots = model3
        ? ((code & 0xC0) === 0x80 ? graphicsRow(code, line, 8) : font.glyphRow(m3Glyph(code, kana), line))
        : ((code & 0x80) ? graphicsRow(code, line) : font.row(code, line));
      for (let d = 0; d < cellWidth; d++) {
        const colour = (dots & (0x80 >> d)) ? TRS80_INK : TRS80_PAPER;
        for (let k = 0; k < dotWidth; k++) pixels[out++] = colour;
      }
    }
  }
}

/**
 * The Model I's "hash" (video RAM snow): the Z80 always wins video RAM.
 * When it reads or writes 3C00-3FFF while the beam is drawing, the video
 * circuit is "handed a zero for that character slice" (George Phillips,
 * "Beamhacking", 48k.ca), so
 * the cell under the beam shows black on that scanline. There are no wait
 * states, so nothing else changes.
 *
 * One Model I T-state is 6 dots, one character, and a line is 112 T-states,
 * so the beam's cell is the T-state of the access within its line. The frame
 * starts with the first visible line and each line with its first visible
 * cell (64 T-states of picture, then 48 of blanking): the true offsets from
 * sync are not documented, so a streak lands where the picture says the beam
 * is, not to the dot. Accesses in the blanking do nothing. In 32-column mode
 * a character is two T-states wide and the whole double-width cell blanks.
 *
 * `note` runs on every video RAM access (tier 1): it stores the beam position
 * in a preallocated list. `apply` blanks a character row's streaks once the
 * row has been drawn from video RAM.
 */
export class Trs80VideoHash {
  /** Line × 64 + cell, in access order. */
  private readonly hits = new Uint16Array(8192);
  private count = 0;
  private applied = 0;

  constructor(private readonly tPerLine: number) {}

  /** Start a field. */
  clear(): void { this.count = 0; this.applied = 0; }

  /** A Z80 access to video RAM `t` T-states into the field. */
  note(t: number): void {
    const line = (t / this.tPerLine) | 0;
    if (line >= TRS80_ROWS * TRS80_CELL_HEIGHT) return;
    const cell = t - line * this.tPerLine;
    if (cell >= TRS80_COLS || this.count === this.hits.length) return;
    this.hits[this.count++] = line * TRS80_COLS + cell;
  }

  /** Blank the streaks on text row `textRow`'s lines, just drawn into
   *  `pixels` (`screenWidth` wide, 6-dot cells; `wide` = 32 columns). */
  apply(pixels: Uint32Array, textRow: number, wide: boolean, screenWidth: number): void {
    const lastLine = (textRow + 1) * TRS80_CELL_HEIGHT - 1;
    while (this.applied < this.count) {
      const hit = this.hits[this.applied];
      const line = (hit / TRS80_COLS) | 0;
      if (line > lastLine) return;
      this.applied++;
      let cell = hit - line * TRS80_COLS;
      if (wide) cell &= ~1;
      const start = (TRS80_BORDER_TOP + line) * screenWidth + TRS80_BORDER_LEFT + cell * TRS80_CELL_WIDTH;
      pixels.fill(TRS80_PAPER, start, start + TRS80_CELL_WIDTH * (wide ? 2 : 1));
    }
  }
}
