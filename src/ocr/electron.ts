/**
 * Acorn Electron screen OCR: where the ULA fetches each character cell from, and
 * which of its sixteen palette pens each logical colour is. The recognition is
 * the BBC's (see `acorn-bitmap.ts`), as the font is.
 *
 * A row of characters is a whole line's worth of byte columns (640 bytes in
 * modes 0-3, 320 in modes 4-6).
 */

import { ACORN_FONT_BYTES, ocrAcornBitmap } from './acorn-bitmap.ts';
import type { OcrResult } from './ocr.ts';

const MODE_SIZE = [0x5000, 0x5000, 0x5000, 0x4000, 0x2800, 0x2800, 0x2000, 0x2800];
const MODE_BPP = [1, 2, 4, 1, 1, 2, 1, 1] as const;
/** The pen each logical colour uses, by bits per pixel: the bits of a pixel
 *  drive the top bits of the pen number, and the rest are low. */
const LOGICAL_PENS = {
  1: [0, 8],
  2: [0, 2, 8, 10],
  4: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
} as const;
/** Characters across the screen, by mode. */
export const ELECTRON_MODE_COLS = [80, 40, 20, 80, 40, 20, 40, 40] as const;
/** Character rows: the gapped text modes 3 and 6 are 25 rows, the rest 32. */
export const ELECTRON_MODE_ROWS = [32, 32, 32, 25, 32, 32, 25, 32] as const;

export const ELECTRON_FONT_BYTES = ACORN_FONT_BYTES;

export interface ElectronOcrInput {
  /** 32K main RAM (addresses == indices). */
  ram: Uint8Array;
  /** ULA screen start address. */
  screenStart: number;
  /** Display mode 0-7 (7 behaves as 4). */
  mode: number;
  /** OS font: characters 32-127, 8 bytes each (see {@link findElectronFont}). */
  font: Uint8Array;
  /** Colour index (r | g<<1 | b<<2) of each of the 16 palette pens. */
  pens: Uint8Array;
  /** Colour index → packed ABGR. */
  palette: Uint32Array;
}

/** Locate the 96-character font in an OS ROM. The table is the BBC's: it starts
 *  with a blank space glyph followed by `!` (18 18 18 18 18 00 18 00) and `"`
 *  (6C 6C 6C 00 …). Returns a zeroed table when it can't be found. */
export function findElectronFont(os: Uint8Array): Uint8Array {
  const sig = [0, 0, 0, 0, 0, 0, 0, 0, 0x18, 0x18, 0x18, 0x18, 0x18, 0x00, 0x18, 0x00,
    0x6C, 0x6C, 0x6C, 0, 0, 0, 0, 0];
  outer: for (let i = 0; i + ELECTRON_FONT_BYTES <= os.length; i++) {
    for (let j = 0; j < sig.length; j++) if (os[i + j] !== sig[j]) continue outer;
    return os.subarray(i, i + ELECTRON_FONT_BYTES);
  }
  return new Uint8Array(ELECTRON_FONT_BYTES);
}

/** Transcribe a screen. The paper returned per cell is a physical colour (0-7)
 *  so the machine can blank matched cells to it. */
export function ocrElectronBitmap(input: ElectronOcrInput): OcrResult {
  const { ram, screenStart, font, pens, palette } = input;
  const mode = input.mode & 7;
  const bpp = MODE_BPP[mode];
  const pitch = (mode & 4 ? 40 : 80) * 8;
  return ocrAcornBitmap({
    ram, bpp, font, palette,
    cols: ELECTRON_MODE_COLS[mode],
    rows: ELECTRON_MODE_ROWS[mode],
    cellAddress: (row, column) => {
      let addr = screenStart + row * pitch + column * 8;
      while (addr & 0x8000) addr -= MODE_SIZE[mode];
      return addr;
    },
    logicalToPhysical: Uint8Array.from(LOGICAL_PENS[bpp], (pen) => pens[pen]),
  });
}
