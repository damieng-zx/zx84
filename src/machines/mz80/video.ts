/**
 * MZ-80K video: 1K of video RAM shown as 40 × 25 characters of 8 × 8 dots,
 * white on black, with no attributes and no bitmap mode.
 *
 * The character generator is a 2K ROM of 256 glyphs, 8 bytes each, indexed by
 * display code. In the European ROM bit 7 is the leftmost dot.
 */

import { MC6847_FONT } from '@/cores/mc6847-font.ts';
import { mzCodeFor } from '@/ocr/sharp-mz.ts';
import {
  MZ80_BORDER_LEFT, MZ80_BORDER_TOP, MZ80_CELL, MZ80_CHARGEN_SIZE, MZ80_COLS, MZ80_SCREEN_WIDTH,
} from './constants.ts';

/** Little-endian RGBA. */
export const MZ80_INK = 0xffffffff;
export const MZ80_PAPER = 0xff000000;

export class Mz80Font {
  readonly rows = new Uint8Array(MZ80_CHARGEN_SIZE);
  /** Whether a real character-generator dump is fitted. */
  real = false;

  constructor() { this.useStandIn(); }

  /** Fit a dump of the character generator; any other size is refused. */
  useRom(data: Uint8Array): boolean {
    if (data.length !== MZ80_CHARGEN_SIZE) return false;
    this.rows.set(data);
    this.real = true;
    return true;
  }

  /** With a bare monitor ROM the MC6847's 5 × 7 letters stand in for the
   *  text, so the prompt can be read; the graphics are blank. */
  useStandIn(): void {
    this.rows.fill(0);
    for (let ascii = 0x21; ascii < 0x60; ascii++) {
      const code = mzCodeFor(String.fromCharCode(ascii));
      if (code < 0) continue;
      // Its glyphs are rows 3 to 9 of a 12-row cell.
      for (let line = 0; line < 7; line++) {
        this.rows[code * MZ80_CELL + line] = MC6847_FONT[(ascii & 0x3F) * 12 + 3 + line];
      }
    }
    this.real = false;
  }
}

/** Draw one line of the picture (0-199) into the bordered buffer. `on` is
 *  V-GATE: with it off the line is black. */
export function renderMz80Line(
  pixels: Uint32Array, vram: Uint8Array, font: Mz80Font, line: number, on: boolean,
): void {
  let out = (MZ80_BORDER_TOP + line) * MZ80_SCREEN_WIDTH + MZ80_BORDER_LEFT;
  if (!on) {
    pixels.fill(MZ80_PAPER, out, out + MZ80_COLS * MZ80_CELL);
    return;
  }
  const row = (line >> 3) * MZ80_COLS;
  const glyphLine = line & 7;
  for (let col = 0; col < MZ80_COLS; col++) {
    const dots = font.rows[vram[row + col] * MZ80_CELL + glyphLine];
    for (let bit = 0x80; bit !== 0; bit >>= 1) pixels[out++] = (dots & bit) !== 0 ? MZ80_INK : MZ80_PAPER;
  }
}
