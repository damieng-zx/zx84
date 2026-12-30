/**
 * Sharp MZ-80 screen OCR.
 *
 * Video RAM is a 40 × 25 grid of display codes, which are not ASCII: 0 is the
 * blank, letters start at 1 and digits at 0x20. The codes below are the ones
 * the SP-1002 monitor's own display-to-ASCII table (0CC6) turns into printable
 * characters, checked against the European character generator: small letters,
 * which Sharp's ASCII scatters above 0x90, are a run from 0x81 here, and 0x50
 * draws an up arrow, Sharp's form of ASCII 5E. The rest are graphics: they
 * read as spaces and stay unmasked, so the TEXT overlay keeps the picture.
 */

import type { OcrResult } from './ocr.ts';

export const MZ_OCR_COLS = 40;
export const MZ_OCR_ROWS = 25;

const CHARS: readonly string[] = (() => {
  const t: string[] = new Array(256).fill('');
  const run = (from: number, chars: string): void => { [...chars].forEach((c, i) => { t[from + i] = c; }); };
  run(0x00, ' ABCDEFGHIJKLMNOPQRSTUVWXYZ£');
  run(0x20, '0123456789-=;/.,');
  t[0x40] = ' ';
  t[0x49] = '?';
  t[0x4F] = ':';
  run(0x50, '^<[');
  run(0x54, ']@');
  t[0x57] = '>';
  t[0x59] = '\\';
  run(0x60, 'π!"#$%&\'()+*');
  run(0x81, 'abcdefghijklmnopqrstuvwxyzä');
  run(0xAA, 'ßüöÜÄÖ');
  t[0xBC] = '¥';
  return t;
})();

/** A display code as text, or '' for a graphic. */
export function mzCharFor(code: number): string { return CHARS[code & 0xFF]; }

/** The display code that shows `ch`, or -1. */
export function mzCodeFor(ch: string): number { return CHARS.indexOf(ch); }

/** Plain text, trailing blanks and blank lines at the bottom trimmed. */
export function mzScreenText(vram: Uint8Array): string {
  const lines: string[] = [];
  for (let row = 0; row < MZ_OCR_ROWS; row++) {
    let line = '';
    for (let col = 0; col < MZ_OCR_COLS; col++) line += CHARS[vram[row * MZ_OCR_COLS + col]] || ' ';
    lines.push(line.trimEnd());
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n');
}

function escapeHtml(value: string): string {
  return value === '<' ? '&lt;' : value === '>' ? '&gt;' : value === '&' ? '&amp;' : value;
}

/** The transcription shaped for the TEXT overlay, in the screen's `ink`. */
export function mzOcrResult(vram: Uint8Array, ink: string): OcrResult {
  const mask: boolean[] = [];
  const text: string[] = [], html: string[] = [];
  for (let row = 0; row < MZ_OCR_ROWS; row++) {
    let line = '', marked = '';
    for (let col = 0; col < MZ_OCR_COLS; col++) {
      const ch = CHARS[vram[row * MZ_OCR_COLS + col]];
      mask.push(ch !== '');
      line += ch || ' ';
      marked += escapeHtml(ch || ' ');
    }
    text.push(line);
    html.push(`<span style="color:${ink}">${marked}</span>`);
  }
  return {
    text: text.join('\n'), html: html.join('\n'), mask,
    grid: '40x25', cellWidth: 8, cellHeight: 8, cols: MZ_OCR_COLS, rows: MZ_OCR_ROWS,
  };
}
