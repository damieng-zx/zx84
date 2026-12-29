/**
 * Amstrad NC100, NC150 and NC200 screen OCR.
 *
 * The LCD is a bitmap in RAM with no character file behind it, but nearly
 * everything the firmware and BBC BASIC print sits on one grid: 80 columns of
 * 6x8 cells by 8 rows, or 16 on the NC200. The A2 (UK) ROM keeps two 256-character fonts, plain and
 * bold, eight bytes a character with the six dots in bits 7-2, and the NC200's has
 * them at the same place. The other styles
 * are made from those as they are drawn:
 *
 *   italic     the bottom four rows move one dot left
 *   underline  the bottom row is filled in
 *   inverse    every dot is flipped
 *
 * So a cell is looked up among all sixteen combinations and either matches one
 * exactly or is not text. The character set is code page 437 with ø, Ø and ↵ in
 * place of ¢, ¥ and the no-break space.
 */

/** Where the two fonts are in the ROM. */
export const NC100_FONT_OFFSET = 0x26ff8;
const FONT_CHARS = 256;
const FONT_BYTES = FONT_CHARS * 8;
const FONTS_END = NC100_FONT_OFFSET + 2 * FONT_BYTES;

export const NC100_OCR_COLS = 80;
export const NC100_OCR_ROWS = 8;
export const NC100_CELL_WIDTH = 6;
export const NC100_CELL_HEIGHT = 8;

/** Bytes from one line of the display to the next. */
const STRIDE = 64;
const FULL = 0x3f;

export const NC100_BOLD = 1;
export const NC100_ITALIC = 2;
export const NC100_UNDERLINE = 4;
export const NC100_INVERSE = 8;

/** Character code → text. */
const CHARSET = [...(
  ' ☺☻♥♦♣♠•◘○◙♂♀♪♫☼►◄↕‼¶§▬↨↑↓→←∟↔▲▼'
  + ' !"#$%&\'()*+,-./0123456789:;<=>?'
  + '@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_'
  + '`abcdefghijklmnopqrstuvwxyz{|}~⌂'
  + 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø₧ƒ'
  + 'áíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐'
  + '└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀'
  + 'αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■↵'
)];

/** A shape's text and the styles it was drawn in. */
interface Glyph { readonly char: string; readonly style: number }

export interface Nc100Font { readonly glyphs: ReadonlyMap<number, Glyph> }

/** Eight rows of six dots as one number (48 bits, so exact). */
function shapeKey(rows: ArrayLike<number>): number {
  let key = 0;
  for (let y = 0; y < NC100_CELL_HEIGHT; y++) key = key * 64 + rows[y];
  return key;
}

/** Whether `rom` has fonts where the A2 firmware keeps them: a blank space,
 *  and ink in every other printable character. */
function hasFonts(rom: Uint8Array): boolean {
  if (rom.length < FONTS_END) return false;
  for (const base of [NC100_FONT_OFFSET, NC100_FONT_OFFSET + FONT_BYTES]) {
    for (let code = 0x20; code < 0x7f; code++) {
      const at = base + code * 8;
      const inked = rom.subarray(at, at + 8).some(b => b !== 0);
      if (inked !== (code !== 0x20)) return false;
      if (rom.subarray(at, at + 8).some(b => (b & 0x03) !== 0)) return false;
    }
  }
  return true;
}

/** Index the ROM's fonts in every style, or null when they are not there. */
export function nc100Font(rom: Uint8Array): Nc100Font | null {
  if (!hasFonts(rom)) return null;
  const glyphs = new Map<number, Glyph>();
  // A solid cell is a space in a highlight or a title bar, not a block graphic.
  glyphs.set(shapeKey(new Array<number>(8).fill(FULL)), { char: ' ', style: NC100_INVERSE });
  const rows = new Array<number>(8);
  // Fewest styles first, so a shape that can be had two ways is the plainer one.
  const styles = Array.from({ length: 16 }, (_, style) => style)
    .sort((a, b) => styleCount(a) - styleCount(b) || a - b);
  for (const style of styles) {
    const base = NC100_FONT_OFFSET + (style & NC100_BOLD ? FONT_BYTES : 0);
    // Letters before graphics and accents, for the same reason.
    for (let i = 0; i < FONT_CHARS; i++) {
      const code = (i + 0x20) & 0xff;
      for (let y = 0; y < 8; y++) {
        let bits = rom[base + code * 8 + y] >> 2;
        if (style & NC100_ITALIC && y >= 4) bits = (bits << 1) & FULL;
        if (style & NC100_UNDERLINE && y === 7) bits = FULL;
        rows[y] = style & NC100_INVERSE ? bits ^ FULL : bits;
      }
      const key = shapeKey(rows);
      if (!glyphs.has(key)) glyphs.set(key, { char: CHARSET[code], style });
    }
  }
  return { glyphs };
}

function styleCount(style: number): number {
  return (style & 1) + (style >> 1 & 1) + (style >> 2 & 1) + (style >> 3 & 1);
}

export interface Nc100OcrCells {
  readonly rows: number;
  /** One entry per cell, row-major; a cell that is not text is a space. */
  readonly chars: string[];
  /** The styles each cell is drawn in. */
  readonly styles: Uint8Array;
  /** True where the TEXT overlay shows the cell and the picture may blank it.
   *  Rules, arrows and the like are read as text but stay in the picture: an
   *  overlay font seldom has them, and a stand-in of another width throws the
   *  whole grid out. */
  readonly mask: boolean[];
}

/** Read the screen held at `start` in `ram`: the full 80-column grid, untrimmed. */
export function nc100ScreenCells(
  ram: Uint8Array, start: number, font: Nc100Font, lines = NC100_OCR_ROWS,
): Nc100OcrCells {
  const count = NC100_OCR_COLS * lines;
  const chars = new Array<string>(count).fill(' ');
  const styles = new Uint8Array(count);
  const mask = new Array<boolean>(count).fill(false);
  const rows = new Array<number>(8);
  for (let row = 0; row < lines; row++) {
    let underlined = false;
    for (let col = 0; col < NC100_OCR_COLS; col++) {
      const bit = col * NC100_CELL_WIDTH;
      for (let y = 0; y < 8; y++) {
        const at = start + (row * 8 + y) * STRIDE + (bit >> 3);
        // Six dots straddle at most two bytes; the second is off the edge only
        // in the last column, whose dots all come from the first.
        rows[y] = ((ram[at] << 8 | ram[at + 1]) >> (10 - (bit & 7))) & FULL;
      }
      const glyph = font.glyphs.get(shapeKey(rows));
      if (!glyph) { underlined = false; continue; }
      const i = row * NC100_OCR_COLS + col;
      let { char, style } = glyph;
      // An underlined space and an underscore look the same: after underlined
      // text it is the space.
      if (char === '_' && underlined) { char = ' '; style |= NC100_UNDERLINE; }
      underlined = (style & NC100_UNDERLINE) !== 0;
      chars[i] = char;
      styles[i] = style;
      mask[i] = char.charCodeAt(0) <= 0xff;
    }
  }
  return { rows: lines, chars, styles, mask };
}

const lineOf = (cells: Nc100OcrCells, row: number): string =>
  cells.chars.slice(row * NC100_OCR_COLS, (row + 1) * NC100_OCR_COLS).join('');

/** Plain text, trailing blanks and blank lines at the bottom trimmed. */
export function nc100CellsText(cells: Nc100OcrCells): string {
  const lines = Array.from({ length: cells.rows }, (_, row) => lineOf(cells, row).trimEnd());
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n');
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The full grid for the TEXT overlay, in the LCD's two colours. The machine
 *  paints the cell behind an inverse character dark, so only the text is set. */
export function nc100CellsHtml(cells: Nc100OcrCells, ink: string, paper: string): string {
  const lines: string[] = [];
  for (let row = 0; row < cells.rows; row++) {
    const at = row * NC100_OCR_COLS;
    const styleAt = (col: number) => (cells.mask[at + col] ? cells.styles[at + col] : 0);
    const charAt = (col: number) => (cells.mask[at + col] ? cells.chars[at + col] : ' ');
    let html = '';
    for (let col = 0; col < NC100_OCR_COLS;) {
      let text = '';
      const style = styleAt(col);
      while (col < NC100_OCR_COLS && styleAt(col) === style) text += charAt(col++);
      const css = [`color:${style & NC100_INVERSE ? paper : ink}`];
      if (style & NC100_BOLD) css.push('font-weight:bold');
      if (style & NC100_ITALIC) css.push('font-style:italic');
      if (style & NC100_UNDERLINE) css.push('text-decoration:underline');
      html += `<span style="${css.join(';')}">${escapeHtml(text)}</span>`;
    }
    lines.push(html);
  }
  return lines.join('\n');
}
