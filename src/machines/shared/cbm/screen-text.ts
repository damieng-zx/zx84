/**
 * A Commodore's text screen as text.
 *
 * The screen holds screen codes, so it can be read straight out of memory
 * rather than recognised from pixels. The codes are the same on all of them
 * (the character ROMs share a layout): the power-on set has capitals at 1-26
 * and graphics at 65-90, the other set lower case at 1-26 and capitals at
 * 65-90. Bit 7 is reverse video, which the text ignores. Graphics characters
 * come out as spaces only when blank, otherwise as `#`, so a picture made of
 * them is not mistaken for text.
 */

import { c64TextChar } from '@/ocr/c64.ts';

/** One character of a screen, `#` for a graphics character. */
export function cbmScreenChar(code: number, lower: boolean): string {
  return c64TextChar(code, lower) ?? '#';
}

/** A screen of cells as text, blanks at the ends of lines and blank lines at
 *  the end removed. `char` gives cell `index`, counted along the rows. */
export function cbmTextRows(columns: number, rows: number, char: (index: number, row: number, col: number) => string): string {
  const out: string[] = [];
  for (let row = 0; row < rows; row++) {
    let line = '';
    for (let col = 0; col < columns; col++) line += char(row * columns + col, row, col);
    out.push(line.replace(/\s+$/, ''));
  }
  while (out.length > 0 && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}

/** The VIC-II's 40×25 text screen, through the chip's own window onto memory.
 *  A bitmap mode says so instead, for the machine called `name`. */
export function vicIIScreenText(vicRead: (addr14: number) => number, regs: Uint8Array, name: string): string {
  if ((regs[0x11] & 0x20) !== 0) return `[${name}] the screen is in a bitmap mode: no text to read`;
  const screen = (regs[0x18] & 0xF0) << 6;
  const lower = (regs[0x18] & 0x02) !== 0;
  const codes = (regs[0x11] & 0x40) !== 0 ? 0x3F : 0xFF;    // extended colour: 64 characters
  return cbmTextRows(40, 25, (i) => cbmScreenChar(vicRead(screen + i) & codes, lower));
}
