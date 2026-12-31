/**
 * Screen-text OCR for the Thomson MO5 and TO7/70.
 *
 * Text is drawn in the bitmap: 40 by 25 cells of 8 by 8, from characters of
 * eight bytes each, bottom row first, from the space on. The monitor finds them
 * by a pointer in RAM, so a program can have its own. ç follows the 96 characters.
 * An accented letter is the letter with its top two rows replaced by the accent.
 *
 * Every 8 by 1 strip has a colour byte of its own, so a cell's ink is the one
 * most of its drawn strips have, and a strip's paper is painted strip by strip.
 */

import { abgrToHex, escapeHtml } from './acorn-bitmap.ts';
import type { OcrResult } from './ocr.ts';

const COLS = 40;
const ROWS = 25;
const FIRST = 0x20;
/** The characters read from a font: the 96 from the space on, and ç. */
const CHARS = 97;
export const THOMSON_FONT_BYTES = CHARS * 8;

/** Codes that differ from ASCII. The solid block is no text. */
const SPECIAL: Readonly<Record<number, string>> = { 0x5E: '↑', 0x60: '—', 0x7E: '‾', 0x7F: ' ', 0x80: 'ç' };

/** The accents' two rows, as the ROM draws them, and as Unicode's marks. */
const ACCENTS = [
  [0x30, 0x18, '\u0300'], [0x0C, 0x18, '\u0301'], [0x18, 0x24, '\u0302'], [0x66, 0x00, '\u0308'],
] as const;
const ACCENTED = 'aeiouy';

type Glyphs = Map<number, Map<number, string>>;

const word = (b: ArrayLike<number>, at: number): number =>
  ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;

function add(glyphs: Glyphs, rows: ArrayLike<number>, ch: string): void {
  const top = word(rows, 0);
  let bottoms = glyphs.get(top);
  if (!bottoms) glyphs.set(top, bottoms = new Map());
  const bottom = word(rows, 4);
  // The first of two characters drawn alike stands.
  if (!bottoms.has(bottom)) bottoms.set(bottom, ch);
}

function addFont(glyphs: Glyphs, font: Uint8Array): void {
  for (let c = 0; c < CHARS && c * 8 + 8 <= font.length; c++) {
    const code = FIRST + c;
    const rows = font.slice(c * 8, c * 8 + 8).reverse();
    const ch = SPECIAL[code] ?? String.fromCharCode(code);
    add(glyphs, rows, ch);
    if (!ACCENTED.includes(ch)) continue;
    for (const [first, second, mark] of ACCENTS) {
      rows[0] = first;
      rows[1] = second;
      add(glyphs, rows, (ch + mark).normalize('NFC'));
    }
  }
}

/** The characters to look for, by their shape. */
export class ThomsonFont {
  private glyphs: Glyphs = new Map();
  private source: Uint8Array[] = [];

  /** Use these fonts, the first one first, each `THOMSON_FONT_BYTES`. */
  use(...fonts: Uint8Array[]): void {
    const same = fonts.length === this.source.length
      && fonts.every((font, i) => font.every((v, at) => v === this.source[i][at]));
    if (same) return;
    this.source = fonts.map((font) => font.slice());
    this.glyphs = new Map();
    // A blank cell is a space, whatever a program's font says.
    add(this.glyphs, new Uint8Array(8), ' ');
    add(this.glyphs, new Uint8Array(8).fill(0xFF), ' ');
    for (const font of fonts) addFont(this.glyphs, font);
  }

  match(rows: Uint8Array): string | undefined {
    return this.glyphs.get(word(rows, 0))?.get(word(rows, 4));
  }
}

export interface ThomsonScreen {
  /** The two planes: 40 bytes a line, 200 lines. */
  readonly shapes: Uint8Array;
  readonly colours: Uint8Array;
  /** What a colour byte's ink and paper are, as ABGR words. */
  readonly ink: Uint32Array;
  readonly paper: Uint32Array;
}

export interface ThomsonOcrResult extends OcrResult {
  /** Per cell: 1 where the letter is the unset pixels (inverse video), so that
   *  what is behind it is the ink. */
  paper: number[];
}

const cell = new Uint8Array(8);
const flipped = new Uint8Array(8);

const flip = (): Uint8Array => { for (let y = 0; y < 8; y++) flipped[y] = cell[y] ^ 0xFF; return flipped; };

/** The character in `cell`, and whether it is in inverse video. */
function read(font: ThomsonFont): { ch: string; inverse: boolean } {
  const plain = font.match(cell);
  if (plain !== undefined) return { ch: plain, inverse: false };
  const inverse = font.match(flip());
  if (inverse !== undefined) return { ch: inverse, inverse: true };
  // The cursor blinks by inverting the bottom row, whatever is there.
  cell[7] ^= 0xFF;
  const under = font.match(cell);
  if (under !== undefined) return { ch: under, inverse: false };
  return { ch: font.match(flip()) ?? ' ', inverse: true };
}

/** The colour most of the letter's strips are drawn in, or -1 where none of
 *  it shows: a letter in the colour of its paper. */
function letterColour(screen: ThomsonScreen, at: number, inverse: boolean): number {
  const { shapes, colours } = screen;
  const front = inverse ? screen.paper : screen.ink;
  const back = inverse ? screen.ink : screen.paper;
  const none = inverse ? 0xFF : 0;
  let best = -1, most = 0;
  for (let y = 0; y < 8; y++) {
    const byte = colours[at + y * COLS];
    if (shapes[at + y * COLS] === none || front[byte] === back[byte]) continue;
    let count = 0;
    for (let z = 0; z < 8; z++) {
      if (shapes[at + z * COLS] !== none && front[colours[at + z * COLS]] === front[byte]) count++;
    }
    if (count > most) { most = count; best = front[byte]; }
  }
  return best;
}

export function ocrThomsonScreen(screen: ThomsonScreen, font: ThomsonFont): ThomsonOcrResult {
  const { shapes } = screen;
  const mask: boolean[] = new Array(COLS * ROWS).fill(false);
  const paper: number[] = new Array(COLS * ROWS).fill(0);
  let text = '', html = '';
  let open = '';                         // the colour of the open <span>, if one is
  const close = () => { if (open) { html += '</span>'; open = ''; } };

  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      const at = row * 8 * COLS + col;
      for (let y = 0; y < 8; y++) cell[y] = shapes[at + y * COLS];
      const { ch, inverse } = read(font);
      const colour = ch === ' ' ? -1 : letterColour(screen, at, inverse);
      if (colour < 0) { close(); text += ' '; html += ' '; continue; }
      const i = row * COLS + col;
      mask[i] = true;
      paper[i] = inverse ? 1 : 0;
      text += ch;
      const hex = abgrToHex(colour);
      if (hex !== open) {
        close();
        html += `<span style="color:${hex}">`;
        open = hex;
      }
      html += escapeHtml(ch);
    }
    close();
    if (row < ROWS - 1) { text += '\n'; html += '\n'; }
  }
  return { text, html, mask, paper, grid: '40x25', cellWidth: 8, cellHeight: 8, cols: COLS, rows: ROWS };
}
