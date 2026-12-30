/**
 * Apple III screen OCR.
 *
 * The text screen is an array of character codes, and the character set, which
 * software loads, is ASCII in every system disk's font: the low seven bits of
 * a cell are its character. Codes below $20 are symbols of the font's own and
 * have no character to offer, so their cells are left as they are drawn.
 *
 * The overlay gets the letters alone. The colour behind each is `paper`, for
 * the picture's own pixels: a background in the overlay would cover the tails
 * of the letters in the row above.
 */

import type { OcrResult } from './ocr.ts';

const ROWS = 24;

export interface Apple3OcrInput {
  /** The code in a cell. */
  readonly code: (row: number, col: number) => number;
  /** A cell's two colours, 0-15. */
  readonly ink: (row: number, col: number) => number;
  readonly paper: (row: number, col: number) => number;
  /** The CSS for a colour. */
  readonly css: (color: number) => string;
  readonly columns: 40 | 80;
  /** False while graphics is showing, which has no text. */
  readonly text: boolean;
}

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };

export function ocrApple3Text(input: Apple3OcrInput): OcrResult & { paper: number[] } {
  const cols = input.columns;
  const mask: boolean[] = new Array(cols * ROWS).fill(false);
  const papers: number[] = new Array(cols * ROWS).fill(0);
  const text: string[] = [];
  const html: string[] = [];
  for (let row = 0; row < ROWS; row++) {
    let line = '';
    let cells = '';
    for (let col = 0; col < cols; col++) {
      const code = input.text ? input.code(row, col) : 0;
      const ascii = code & 0x7F;
      if (ascii < 0x20 || ascii === 0x7F) {
        line += ' ';
        cells += '<span> </span>';
        continue;
      }
      const ch = String.fromCharCode(ascii);
      mask[row * cols + col] = true;
      line += ch;
      const inverse = (code & 0x80) === 0;
      const ink = input.ink(row, col), paper = input.paper(row, col);
      papers[row * cols + col] = inverse ? ink : paper;
      cells += `<span style="color:${input.css(inverse ? paper : ink)}">${ESCAPES[ch] ?? ch}</span>`;
    }
    text.push(line);
    html.push(`<div>${cells}</div>`);
  }
  return {
    text: text.join('\n'), html: html.join(''), mask, paper: papers,
    grid: `${cols}x${ROWS}`, cellWidth: 560 / cols, cellHeight: 8, cols, rows: ROWS,
  };
}
