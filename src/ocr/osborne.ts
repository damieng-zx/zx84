/**
 * Osborne 1 screen OCR.
 *
 * Video RAM holds character codes, so the text is read, not recognised. Bit 7
 * is the underline and is dropped. Codes 00-1F are block graphics: they read as
 * spaces and stay unmasked, so the TEXT overlay keeps the picture.
 *
 * The screen shows 52 columns by 24 rows of a page of 128 by 32, from any
 * starting cell, and wraps round its edges.
 */

import type { OcrResult } from './ocr.ts';

export const OSBORNE_OCR_COLS = 52;
export const OSBORNE_OCR_ROWS = 24;
const PAGE_COLS = 128;
const PAGE_ROWS = 32;

const isText = (code: number): boolean => code >= 0x20 && code < 0x7F;

const char = (code: number): string => (isText(code) ? String.fromCharCode(code) : ' ');

/** Rows of text with trailing blanks, and blank rows at the bottom, trimmed. */
const trimRows = (rows: string[]): string => rows.map(row => row.trimEnd()).join('\n').replace(/\n+$/, '');

/** The codes the window shows, bit 7 removed. */
function windowCodes(vram: Uint8Array, startCol: number, startRow: number): Uint8Array {
  const codes = new Uint8Array(OSBORNE_OCR_COLS * OSBORNE_OCR_ROWS);
  for (let i = 0; i < codes.length; i++) {
    const row = (startRow + Math.floor(i / OSBORNE_OCR_COLS)) % PAGE_ROWS;
    const col = (startCol + i % OSBORNE_OCR_COLS) % PAGE_COLS;
    codes[i] = vram[row * PAGE_COLS + col] & 0x7F;
  }
  return codes;
}

function rowText(codes: Uint8Array, row: number): string {
  return Array.from(codes.subarray(row * OSBORNE_OCR_COLS, (row + 1) * OSBORNE_OCR_COLS), char).join('');
}

/** Plain text of the window. */
export function osborneScreenText(vram: Uint8Array, startCol = 0, startRow = 0): string {
  const codes = windowCodes(vram, startCol, startRow);
  return trimRows(Array.from({ length: OSBORNE_OCR_ROWS }, (_, row) => rowText(codes, row)));
}

/** Plain text of the whole page, from its first cell, wherever the window is. */
export function osbornePageText(vram: Uint8Array): string {
  return trimRows(Array.from({ length: PAGE_ROWS }, (_, row) =>
    Array.from(vram.subarray(row * PAGE_COLS, (row + 1) * PAGE_COLS), code => char(code & 0x7F)).join('')));
}

/** The transcription shaped for the TEXT overlay. */
export function osborneOcrResult(vram: Uint8Array, startCol: number, startRow: number): OcrResult {
  const codes = windowCodes(vram, startCol, startRow);
  const lines = Array.from({ length: OSBORNE_OCR_ROWS }, (_, row) => rowText(codes, row));
  const escape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return {
    text: lines.join('\n'),
    html: lines.map(line => `<span style="color:#ffffff">${escape(line)}</span>`).join('\n'),
    mask: Array.from(codes, isText),
    grid: '52x24', cellWidth: 8, cellHeight: 10, cols: OSBORNE_OCR_COLS, rows: OSBORNE_OCR_ROWS,
  };
}
