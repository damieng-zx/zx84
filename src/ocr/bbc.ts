/**
 * BBC Micro screen-text OCR (Mode 7 teletext).
 *
 * In Mode 7 the screen is not a pixel grid to be recognised but a 40×25 array
 * of SAA5050 display bytes fetched through the 6845's MA — so transcription is
 * a read, exactly like the Jupiter Ace. Each byte's low seven bits are the
 * teletext character code (bit 7 is the flash attribute); the ROM renderer in
 * `machines/bbc/bbc-video.ts` masks to seven bits, and this engine mirrors it:
 *
 *   0x00-0x1F  control codes — recolor the fg/bg, select alpha vs mosaic;
 *              they draw nothing, so they read as blank cells.
 *   0x20-0x7F  the SAA5050's English character set, read through to text.
 *   graphic    while the SAA5050 is in mosaic mode the codes 0x20-0x3F and
 *              0x60-0x7F draw block graphics, not text, and read as blank; the
 *              capitals 0x40-0x5F still show.
 *
 * Colour state carries left-to-right within a row and starts afresh on the
 * next, so the state machine below tracks it exactly as the SAA5050 core does.
 * On the lower row of a double-height pair only the double-height cells show.
 *
 * Bitmap modes 0-6 are recognised instead (see `acorn-bitmap.ts`): each
 * character cell is decoded back to an 8×8 glyph and matched against the MOS
 * font, as the CPC engine does.
 *
 * Consumed by the MCP `ocr` tool via `BbcMachine.ocrScreenForMcp` and by the
 * TEXT overlay through the BBC frame probe's transcribe driver.
 */

import { saa5050Char } from '@/cores/saa5050-font.ts';
import {
  abgrToHex, ACORN_FONT_BYTES, escapeHtml, ocrAcornBitmap, trimmedText,
} from './acorn-bitmap.ts';
import type { OcrGridName, OcrResult } from './ocr.ts';

/** Mode 7 teletext window, in display bytes. */
export const BBC_MODE7_COLS = 40;
export const BBC_MODE7_ROWS = 25;
/** One SAA5050 cell in the frame buffer: 12 pixels by 10 scanlines (the
 *  core's rounded 12×20 cell, its interlaced half-line pairs blended). */
export const BBC_MODE7_CELL_W = 12;
export const BBC_MODE7_CELL_H = 10;
/** Top-left of the teletext window within the 640×256 active picture — the
 *  same centring `BbcVideo.renderTeletext` uses (the machine adds its border). */
export const BBC_MODE7_ORIGIN_X = (640 - BBC_MODE7_COLS * BBC_MODE7_CELL_W) >> 1;
export const BBC_MODE7_ORIGIN_Y = (256 - BBC_MODE7_ROWS * BBC_MODE7_CELL_H) >> 1;
/** Grid label stamped on the result. */
export const BBC_MODE7_GRID: OcrGridName = '40x25';

/** Teletext address translation from the 6845 MA: bit 11 selects the 0x7C00
 *  block and bit 10 is ignored. Mirrors `teletextAddr` in `bbc-video.ts`. */
export function teletextAddr(ma: number): number {
  return (0x3C00 | ((ma & 0x0800) << 3) | (ma & 0x03FF)) & 0x7FFF;
}

/** The state the SAA5050 carries across a row's display bytes. */
interface TeletextState {
  fg: number;
  bg: number;
  graphics: boolean;
  concealed: boolean;
  double: boolean;
}

function resetState(s: TeletextState): void {
  s.fg = 7;
  s.bg = 0;
  s.graphics = false;
  s.concealed = false;
  s.double = false;
}

/** Apply a control code (0x00-0x1F), as `Saa5050` does. The cell itself reads
 *  as blank, so set-at and set-after codes need no distinction here. */
function applyControl(s: TeletextState, c: number): void {
  if ((c & 0x08) === 0) {             // alpha or mosaic colour; 0x00/0x10 do nothing
    if ((c & 0x07) === 0) return;
    s.fg = c & 7;
    s.graphics = (c & 0x10) !== 0;
    s.concealed = false;
    return;
  }
  switch (c) {
    case 0x0C: s.double = false; break;                       // normal height
    case 0x0D: s.double = true; break;                        // double height
    case 0x18: s.concealed = true; break;
    case 0x1C: s.bg = 0; break;                               // black background
    case 0x1D: s.bg = s.fg; break;                            // new background
    // Separated and held mosaics read as blank either way.
  }
}

/** Inputs describing the Mode 7 display to transcribe. */
export interface BbcOcrInput {
  /** 32KB main RAM (addresses == indices). */
  ram: Uint8Array;
  /** 6845 display start address (R12/R13). */
  displayStart: number;
  /** 6845 R1 — MA units advanced per displayed row (40 in Mode 7). */
  stride: number;
  /** Active 8-entry BBC physical palette, packed ABGR (0xAABBGGRR), for HTML. */
  palette: Uint32Array;
}

/** Decode the whole field. When `styled` is false the colour/mask work is
 *  skipped and only the text rows are built. */
function decode(
  input: BbcOcrInput, styled: boolean,
): { text: string; html: string; mask: boolean[]; paper: number[] } {
  const { ram, displayStart, stride, palette } = input;
  const cols = BBC_MODE7_COLS, rows = BBC_MODE7_ROWS;
  const state: TeletextState = { fg: 7, bg: 0, graphics: false, concealed: false, double: false };
  let lower = false;                     // lower row of a double-height pair

  const mask: boolean[] = styled ? new Array(cols * rows) : [];
  const paper: number[] = styled ? new Array(cols * rows) : [];
  let text = '', html = '';
  let spanOpen = false, curHex = '';

  for (let row = 0; row < rows; row++) {
    const maRow = displayStart + row * (stride || cols);
    let anyDouble = false;
    resetState(state);
    for (let col = 0; col < cols; col++) {
      const byte = ram[teletextAddr(maRow + col)] & 0xFF;
      const code = byte & 0x7F;
      let ch = ' ';

      if (code < 0x20) {
        applyControl(state, code);
        if (code === 0x0D) anyDouble = true;
      } else if (!state.concealed && (!lower || state.double)
        && !(state.graphics && (code & 0x20) !== 0)) {
        ch = saa5050Char(code);
      }

      text += ch;
      if (!styled) continue;

      const idx = row * cols + col;
      const matched = ch !== ' ';
      mask[idx] = matched;
      paper[idx] = state.bg;
      if (!matched) {
        if (spanOpen) { html += '</span>'; spanOpen = false; curHex = ''; }
        html += ' ';
        continue;
      }
      const hex = abgrToHex(palette[state.fg & 7]);
      if (hex !== curHex) {
        if (spanOpen) html += '</span>';
        html += `<span style="color:${hex}">`;
        curHex = hex;
        spanOpen = true;
      }
      html += escapeHtml(ch);
    }
    if (spanOpen) { html += '</span>'; spanOpen = false; curHex = ''; }
    lower = anyDouble && !lower;
    if (row < rows - 1) text += '\n';
    if (styled && row < rows - 1) html += '\n';
  }

  return { text, html, mask, paper };
}

/** The BBC Mode 7 screen-text engine. */
export class BbcScreenText {
  /** Transcribe the field to plain text (rows separated by newlines, trailing
   *  blanks trimmed). Used by the MCP `ocr` tool. */
  ocr(input: BbcOcrInput): string { return trimmedText(decode(input, false).text); }

  /** Styled transcription (text + coloured HTML + match mask + paper pens) for
   *  the TEXT overlay. The mask marks recognised, non-space cells so the
   *  driver can blank the bitmap glyph underneath and let the crisp overlay
   *  text take its place. */
  ocrStyled(input: BbcOcrInput): OcrResult {
    const { text, html, mask, paper } = decode(input, true);
    return {
      text, html, mask, paper,
      grid: BBC_MODE7_GRID,
      cellWidth: BBC_MODE7_CELL_W,
      cellHeight: BBC_MODE7_CELL_H,
      cols: BBC_MODE7_COLS,
      rows: BBC_MODE7_ROWS,
    };
  }
}

// ── Bitmap modes 0-6 ────────────────────────────────────────────────────────

/** Size of the MOS 1.20 font, at the start of the OS ROM. */
export const BBC_FONT_BYTES = ACORN_FONT_BYTES;

/** Inputs describing a bitmap-mode display. */
export interface BbcBitmapOcrInput {
  /** 32KB main RAM (addresses == indices). */
  ram: Uint8Array;
  /** 6845 display start address (R12/R13). */
  displayStart: number;
  /** 6845 R1 — MA units (display bytes per scanline / 8) per row. */
  stride: number;
  /** 6845 R6 — character rows displayed. */
  rows: number;
  /** Bits per pixel for the mode (1, 2 or 4). */
  bpp: 1 | 2 | 4;
  /** Amount subtracted from an address that overruns 0x7FFF (hardware scroll). */
  wrapSubtract: number;
  /** MOS font: characters 32-127, 8 bytes each (the first 768 bytes of the OS ROM). */
  font: Uint8Array;
  /** Logical → physical colour map (the Video ULA palette). */
  logicalToPhysical: Uint8Array;
  /** Active 8-entry physical palette, packed ABGR, for HTML. */
  palette: Uint32Array;
}

/** Characters per row for a bitmap mode. */
export function bbcBitmapCols(stride: number, bpp: 1 | 2 | 4): number {
  return Math.floor(stride / bpp);
}

/** Transcribe a bitmap-mode screen. The paper returned per cell is a physical
 *  colour (0-7) so the machine can blank matched cells to it. */
export function ocrBbcBitmap(input: BbcBitmapOcrInput): OcrResult {
  const { ram, displayStart, stride, rows, bpp, wrapSubtract, font, palette } = input;
  return ocrAcornBitmap({
    ram, rows, bpp, font, palette,
    cols: bbcBitmapCols(stride, bpp),
    cellAddress: (row, column) => {
      const ma = displayStart + row * stride + column;
      const addr = (ma & 0x1FFF) << 3;
      return (ma & 0x1000 ? addr - wrapSubtract : addr) & 0x7FFF;
    },
    logicalToPhysical: input.logicalToPhysical,
  });
}
