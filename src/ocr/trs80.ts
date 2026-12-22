/**
 * TRS-80 screen OCR.
 *
 * Video RAM at 0x3C00 is a 64 × 16 grid of character codes, so the text is
 * read, not recognised. Codes 0x20-0x7F are ASCII (a stock Model I only ever
 * holds 0x20-0x5F, see machines/trs80/video.ts; 0x60-0x7F appear with the
 * lowercase modification, and on every Model III). Codes with bit 7 set are
 * block graphics or, on the Model III, special symbols: they read
 * as spaces and stay unmasked, so the TEXT overlay keeps the picture.
 *
 * In 32-column mode only the even addresses are shown, so only they are read.
 */

import type { OcrResult } from './ocr.ts';

export const TRS80_OCR_COLS = 64;
export const TRS80_OCR_ROWS = 16;

/** One transcribed screen, the full untrimmed grid. */
export interface Trs80OcrCells {
  chars: string[];
  /** True where the cell held a printable character. */
  mask: boolean[];
  cols: number;
  rows: number;
}

/** A video RAM code as text: printable ASCII or a space. */
export function trs80CharFor(code: number): string {
  return code >= 0x20 && code < 0x7F ? String.fromCharCode(code) : ' ';
}

export function trs80ScreenCells(vram: Uint8Array, wide = false): Trs80OcrCells {
  const cols = wide ? TRS80_OCR_COLS / 2 : TRS80_OCR_COLS;
  const step = wide ? 2 : 1;
  const count = cols * TRS80_OCR_ROWS;
  const chars: string[] = new Array(count);
  const mask: boolean[] = new Array(count);
  for (let row = 0; row < TRS80_OCR_ROWS; row++) {
    for (let col = 0; col < cols; col++) {
      const addr = row * TRS80_OCR_COLS + col * step;
      const code = addr < vram.length ? vram[addr] : 0x20;
      const idx = row * cols + col;
      chars[idx] = trs80CharFor(code);
      mask[idx] = code >= 0x20 && code < 0x7F;
    }
  }
  return { chars, mask, cols, rows: TRS80_OCR_ROWS };
}

/** Plain text, trailing blanks and blank lines at the bottom trimmed. */
export function trs80ScreenText(vram: Uint8Array, wide = false): string {
  const cells = trs80ScreenCells(vram, wide);
  const lines: string[] = [];
  for (let row = 0; row < cells.rows; row++) {
    const from = row * cells.cols;
    lines.push(cells.chars.slice(from, from + cells.cols).join('').replace(/\s+$/, ''));
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n');
}

function escapeHtml(value: string): string {
  return value === '<' ? '&lt;' : value === '>' ? '&gt;' : value === '&' ? '&amp;' : value;
}

/** White text, as the Model I's monitor draws it. */
const INK = '#ffffff';

/** The transcription shaped for the TEXT overlay. `cellWidth` is the dots
 *  across a cell: 6 on the Model I, 8 on the Model III. */
export function trs80OcrResult(cells: Trs80OcrCells, cellWidth = 6): OcrResult {
  let text = '', html = '';
  for (let row = 0; row < cells.rows; row++) {
    const from = row * cells.cols;
    let line = '';
    for (let col = 0; col < cells.cols; col++) {
      line += escapeHtml(cells.chars[from + col]);
      text += cells.chars[from + col];
    }
    html += `<span style="color:${INK}">${line}</span>`;
    if (row < cells.rows - 1) { text += '\n'; html += '\n'; }
  }
  return {
    text, html, mask: cells.mask, grid: cells.cols === 64 ? '64x16' : '32x16',
    cellWidth: cells.cols === 64 ? cellWidth : cellWidth * 2, cellHeight: 12, cols: cells.cols, rows: cells.rows,
  };
}
