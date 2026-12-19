/**
 * Color Computer and Dragon screen OCR.
 *
 * In the VDG's text mode the SAM shows 512 bytes from its display offset as
 * 32 × 16 character codes, so the text is read, not recognised. A code with
 * bit 7 clear is a character: bits 0-5 the glyph ($00-$1F are @ A-Z [ \ ] ↑ ←,
 * $20-$3F the space, digits and punctuation) and bit 6 the VDG's INV. Color
 * BASIC writes upper case with INV set and shows lower case as the inverse
 * upper-case letter (INV clear), so an INV-clear letter reads as lower case.
 * Codes with bit 7 set are semigraphic blocks: they read as spaces and stay
 * unmasked, so the TEXT overlay keeps the picture.
 *
 * The MC6847T1's true lowercase (the 2B) uses the same codes, so it reads the
 * same way.
 */

import { MC6847_FONT } from '@/cores/mc6847-font.ts';
import type { OcrResult } from './ocr.ts';

export const COCO_OCR_COLS = 32;
export const COCO_OCR_ROWS = 16;

/** A display code as text: its character, or a space for a block. */
export function cocoCharFor(code: number): string {
  if ((code & 0x80) !== 0) return ' ';
  const glyph = code & 0x3F;
  if (glyph >= 0x20) return String.fromCharCode(glyph);
  const upper = glyph + 0x40;
  const letter = upper >= 0x41 && upper <= 0x5A;
  return String.fromCharCode((code & 0x40) === 0 && letter ? upper + 0x20 : upper);
}

/** One transcribed screen, the full untrimmed grid. */
export interface CocoOcrCells {
  chars: string[];
  /** True where an exact character can replace the original pixels. */
  mask: boolean[];
  cols: number;
  rows: number;
}

/** The text screen at `base` in `ram`. */
export function cocoScreenCells(ram: Uint8Array, base: number, linesPerRow = 12): CocoOcrCells {
  const count = COCO_OCR_COLS * COCO_OCR_ROWS;
  const chars: string[] = new Array(count);
  const mask: boolean[] = new Array(count);
  const repeats = 12 / linesPerRow;
  const addressMask = ram.length - 1;
  for (let i = 0; i < count; i++) {
    const start = base + Math.floor(i / 32) * 32 * repeats + i % 32;
    const code = repeats === 1 ? ram[start & addressMask] : mixedGlyph(ram, start, linesPerRow);
    chars[i] = cocoCharFor(code);
    mask[i] = code < 0x80;
  }
  return { chars, mask, cols: COCO_OCR_COLS, rows: COCO_OCR_ROWS };
}

/**
 * In SG8/12/24 a different byte can feed each strip of a character.
 * For example, Blockdown packs the top strokes of several letters using
 * the same code. Check the middle strip's glyph against the visible dots,
 * tolerating up to four changed dots (e.g. rounded corners of an O).
 * Mark an approximate reading with bit 8 so the overlay keeps the
 * original pixels. Reject mixed backgrounds and semigraphic strips.
 */
function mixedGlyph(ram: Uint8Array, start: number, linesPerRow: number): number {
  const mask = ram.length - 1;
  const candidate = ram[(start + Math.floor(5 / linesPerRow) * 32) & mask];
  if (candidate & 0x80) return 0x80;
  let errors = 0;
  for (let y = 0; y < 12; y++) {
    const part = ram[(start + Math.floor(y / linesPerRow) * 32) & mask];
    if (part === candidate) continue;
    if ((part ^ candidate) & 0xC0) return 0x80;
    let dots = MC6847_FONT[(candidate & 63) * 12 + y] ^ MC6847_FONT[(part & 63) * 12 + y];
    while (dots) {
      if (++errors > 4) return 0x80;
      dots &= dots - 1;
    }
  }
  return errors ? candidate | 0x100 : candidate;
}

/** Plain text, trailing blanks and blank lines at the bottom trimmed. */
export function cocoScreenText(ram: Uint8Array, base: number, linesPerRow = 12): string {
  const cells = cocoScreenCells(ram, base, linesPerRow);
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

/** The transcription shaped for the TEXT overlay; `ink` gives each cell's
 *  text colour (a CSS colour), as the screen draws it. */
export function cocoOcrResult(cells: CocoOcrCells, ink: (index: number) => string): OcrResult {
  let text = '', html = '';
  for (let row = 0; row < cells.rows; row++) {
    const from = row * cells.cols;
    let run = '', runInk = '';
    for (let col = 0; col < cells.cols; col++) {
      const i = from + col;
      const colour = cells.mask[i] ? ink(i) : runInk;
      if (colour !== runInk && run !== '') { html += `<span style="color:${runInk || '#000'}">${run}</span>`; run = ''; }
      runInk = colour;
      run += cells.mask[i] ? escapeHtml(cells.chars[i]) : ' ';
      text += cells.chars[i];
    }
    if (run !== '') html += `<span style="color:${runInk || '#000'}">${run}</span>`;
    if (row < cells.rows - 1) { text += '\n'; html += '\n'; }
  }
  return {
    text, html, mask: cells.mask, grid: '32x16',
    cellWidth: 8, cellHeight: 12, cols: cells.cols, rows: cells.rows,
  };
}
