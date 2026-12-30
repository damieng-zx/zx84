/**
 * Commodore PET screen text.
 *
 * The screen holds character codes and the characters are always the ROM's, so
 * the codes alone say what is there: capitals and signs, with either graphics or
 * the other case of letters above them. The top bit shows a character reversed.
 */

import type { OcrGridName } from '@/ocr/ocr.ts';
import { c64TextChar, cbmGridText, type C64OcrResult } from '@/ocr/c64.ts';

/** The character a screen code shows, or null for graphics. `lower` picks the
 *  second set; the first PETs had its two cases the other way round. */
export function petTextChar(code: number, lower: boolean, swappedCase: boolean): string | null {
  const c = code & 0x7F;
  if (c === 28) return '\\';          // where the 64 has a pound sign
  const ch = c64TextChar(c, lower);
  if (!lower || !swappedCase || ch === null || !/[a-z]/i.test(ch)) return ch;
  return ch < 'a' ? ch.toLowerCase() : ch.toUpperCase();
}

export interface PetOcrInput {
  readonly screen: Uint8Array;
  /** The address of the first character. */
  readonly start: number;
  readonly cols: number;
  readonly rows: number;
  readonly lower: boolean;
  readonly swappedCase: boolean;
  /** The whole screen is reversed. */
  readonly reversed: boolean;
  /** Dark and lit, as ABGR. */
  readonly palette: Uint32Array;
}

export function petOcrGrid(input: PetOcrInput): C64OcrResult {
  const { screen, cols, rows } = input;
  const n = cols * rows;
  const cells: string[] = new Array(n).fill(' ');
  const ink: number[] = new Array(n).fill(1);
  const paper: number[] = new Array(n).fill(0);
  const mask: boolean[] = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    const code = screen[(input.start + i) & (screen.length - 1)];
    const ch = petTextChar(code, input.lower, input.swappedCase);
    if (ch === null || ch === ' ') continue;
    const reversed = ((code & 0x80) !== 0) !== input.reversed;
    cells[i] = ch;
    mask[i] = true;
    ink[i] = reversed ? 0 : 1;
    paper[i] = reversed ? 1 : 0;
  }
  const { text, html } = cbmGridText(cells, ink, cols, rows, input.palette);
  const grid = `${cols}x${rows}` as OcrGridName;
  return { text, html, mask, paper, grid, cellWidth: 8, cellHeight: 8, cols, rows };
}
