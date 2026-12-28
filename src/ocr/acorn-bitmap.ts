/**
 * Screen-text OCR for the bitmap modes of the BBC Micro and the Electron.
 *
 * The OS prints text in every bitmap mode by plotting 8×8 glyphs from its
 * 96-character font (32-127, most significant bit leftmost), which is the same
 * on both machines. A character is always 8 pixels wide, so it spans 1, 2 or 4
 * display bytes at 1, 2 or 4 bits per pixel. Each cell is decoded to its logical
 * colours, split into paper (the majority corner colour) and ink, and the
 * one-bit glyph matched against the font in normal and inverse video.
 *
 * Display memory is cell-major: each byte column of a character row is eight
 * consecutive bytes, one per scanline. Where a byte column starts is each
 * machine's own (the 6845 and the ULA address and wrap the screen differently).
 */

import type { BbcOcrGrid, OcrResult } from './ocr.ts';

const FONT_CHARS = 96;
/** Size of the OS font: characters 32-127, eight bytes each. */
export const ACORN_FONT_BYTES = FONT_CHARS * 8;

export interface AcornBitmapScreen {
  /** 32KB main RAM (addresses == indices). */
  readonly ram: Uint8Array;
  readonly cols: number;
  readonly rows: number;
  readonly bpp: 1 | 2 | 4;
  /** Address (a multiple of 8, below 0x8000) of a byte column of a character row. */
  cellAddress(row: number, byteColumn: number): number;
  /** The OS font (`ACORN_FONT_BYTES`). */
  readonly font: Uint8Array;
  /** Logical colour (0 to 2^bpp - 1) → physical colour (0-7). */
  readonly logicalToPhysical: Uint8Array;
  /** The eight physical colours, packed ABGR. */
  readonly palette: Uint32Array;
}

/** ABGR (0xAABBGGRR) → CSS #rrggbb. */
export function abgrToHex(abgr: number): string {
  const r = abgr & 0xFF, g = (abgr >>> 8) & 0xFF, b = (abgr >>> 16) & 0xFF;
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
}

export function escapeHtml(ch: string): string {
  if (ch === '<') return '&lt;';
  if (ch === '>') return '&gt;';
  if (ch === '&') return '&amp;';
  return ch;
}

/** Text with the blanks that end each row, and the blank rows at the foot, removed. */
export function trimmedText(text: string): string {
  const rows = text.split('\n').map((r) => r.replace(/\s+$/, ''));
  while (rows.length > 0 && rows[rows.length - 1] === '') rows.pop();
  return rows.join('\n');
}

/** Logical colours of one display byte's pixels, left to right: a pixel's bits
 *  are spread across the byte, one from each of `bpp` equal groups. */
function decodeByte(byte: number, bpp: number, out: Uint8Array, at: number): void {
  const n = 8 / bpp;
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let j = 0; j < bpp; j++) v = (v << 1) | ((byte >> ((bpp - 1 - j) * n + (n - 1 - i))) & 1);
    out[at + i] = v;
  }
}

const cell = new Uint8Array(64);
const glyph = new Uint8Array(8);

/** Decode a cell into `glyph`; returns its logical [ink, paper], ink -1 where
 *  the cell is all one colour. */
function extractCell(screen: AcornBitmapScreen, col: number, row: number): [number, number] {
  const { ram, bpp } = screen;
  const width = 8 / bpp;
  for (let k = 0; k < bpp; k++) {
    const addr = screen.cellAddress(row, col * bpp + k);
    for (let line = 0; line < 8; line++) decodeByte(ram[addr + line], bpp, cell, line * 8 + k * width);
  }
  const counts = new Uint16Array(16);
  for (const v of cell) counts[v]++;
  const corner = new Uint8Array(16);
  corner[cell[0]]++; corner[cell[7]]++; corner[cell[56]]++; corner[cell[63]]++;
  let paper = 0, best = -1;
  for (let c = 0; c < 16; c++) if (corner[c] > best) { best = corner[c]; paper = c; }
  let ink = -1, inkBest = 0;
  for (let c = 0; c < 16; c++) if (c !== paper && counts[c] > inkBest) { inkBest = counts[c]; ink = c; }
  for (let line = 0; line < 8; line++) {
    let g = 0;
    for (let x = 0; x < 8; x++) if (cell[line * 8 + x] !== paper) g |= 0x80 >> x;
    glyph[line] = g;
  }
  return [ink, paper];
}

/** Match `glyph` against the font (normal, then inverse video). Returns the
 *  character code, or -1. A blank cell matches space. */
function matchGlyph(font: Uint8Array): number {
  for (const flip of [0x00, 0xFF]) {
    for (let c = 0; c < FONT_CHARS; c++) {
      let line = 0;
      while (line < 8 && glyph[line] === (font[c * 8 + line] ^ flip)) line++;
      if (line === 8) return 32 + c;
    }
  }
  return -1;
}

/** Acorn's font puts '£' at code 96 (the backtick position). */
function acornChar(code: number): string {
  if (code < 0 || code === 127) return ' ';
  return code === 96 ? '£' : String.fromCharCode(code);
}

/** Transcribe a screen. The paper returned per cell is a physical colour (0-7)
 *  so the machine can blank matched cells to it. */
export function ocrAcornBitmap(screen: AcornBitmapScreen): OcrResult {
  const { cols, rows, logicalToPhysical, palette } = screen;
  const mask: boolean[] = new Array(cols * rows);
  const paper: number[] = new Array(cols * rows);
  let text = '', html = '';
  let curHex = '';                       // the colour of the open <span>, if one is
  const closeSpan = () => { if (curHex) { html += '</span>'; curHex = ''; } };
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const idx = row * cols + col;
      const [ink, pap] = extractCell(screen, col, row);
      const ch = acornChar(matchGlyph(screen.font));
      paper[idx] = logicalToPhysical[pap] & 7;
      mask[idx] = ch !== ' ';
      text += ch;
      if (ch === ' ') { closeSpan(); html += ' '; continue; }
      const hex = abgrToHex(palette[logicalToPhysical[ink < 0 ? pap : ink] & 7]);
      if (hex !== curHex) {
        closeSpan();
        html += `<span style="color:${hex}">`;
        curHex = hex;
      }
      html += escapeHtml(ch);
    }
    closeSpan();
    if (row < rows - 1) { text += '\n'; html += '\n'; }
  }
  return {
    text, html, mask, paper,
    grid: `${cols}x${rows}` as BbcOcrGrid,
    cellWidth: 8, cellHeight: 8, cols, rows,
  };
}
