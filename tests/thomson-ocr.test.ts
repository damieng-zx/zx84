/**
 * The Thomsons' text reader (src/ocr/thomson.ts), on screens and a font made
 * here by hand. A font has eight bytes a character, bottom row first, from the
 * space on; the accents' two rows are the ROM's.
 */
import { describe, expect, it } from 'vitest';
import { ocrThomsonScreen, ThomsonFont, THOMSON_FONT_BYTES } from '@/ocr/thomson.ts';

/** As drawn, top row first. */
const A = [0x18, 0x24, 0x42, 0x42, 0x7E, 0x42, 0x42, 0x00];
const E = [0x00, 0x00, 0x3C, 0x42, 0x7E, 0x40, 0x3C, 0x00];
const CEDILLA = [0x00, 0x00, 0x3C, 0x40, 0x40, 0x3C, 0x08, 0x18];
const SOLID = new Array<number>(8).fill(0xFF);

function fontOf(shapes: Record<number, readonly number[]>): Uint8Array {
  const font = new Uint8Array(THOMSON_FONT_BYTES);
  for (const [code, rows] of Object.entries(shapes)) font.set([...rows].reverse(), (Number(code) - 0x20) * 8);
  return font;
}
const ROM = fontOf({ 0x41: A, 0x65: E, 0x7F: SOLID, 0x80: CEDILLA });

const RED = 0xFF0000FF, BLUE = 0xFFFF0000;

/** A blank screen whose colour bytes are ink in the high half and paper in the
 *  low: 1 red, 2 blue, anything else black. */
function page(...fonts: Uint8Array[]) {
  const colour = (n: number) => (n === 1 ? RED : n === 2 ? BLUE : 0xFF000000);
  const screen = {
    shapes: new Uint8Array(8000),
    colours: new Uint8Array(8000).fill(0x10),
    ink: Uint32Array.from({ length: 256 }, (_, b) => colour(b >> 4)),
    paper: Uint32Array.from({ length: 256 }, (_, b) => colour(b & 15)),
  };
  const font = new ThomsonFont();
  font.use(...(fonts.length ? fonts : [ROM]));
  return {
    put(col: number, row: number, rows: readonly number[], colours: number | readonly number[] = 0x10) {
      rows.forEach((bits, y) => {
        const at = (row * 8 + y) * 40 + col;
        screen.shapes[at] = bits;
        screen.colours[at] = typeof colours === 'number' ? colours : colours[y];
      });
    },
    read: () => ocrThomsonScreen(screen, font),
  };
}
const inverted = (rows: readonly number[]) => rows.map((b) => b ^ 0xFF);

describe('the Thomson text reader', () => {
  it('reads the first and the last cell of 40 by 25', () => {
    const p = page();
    p.put(0, 0, A);
    p.put(39, 24, E);
    const { text, mask } = p.read();
    const rows = text.split('\n');
    expect(rows).toHaveLength(25);
    expect(rows.every((row) => row.length === 40)).toBe(true);
    expect([rows[0][0], rows[24][39]]).toEqual(['A', 'e']);
    expect(mask.flatMap((on, i) => (on ? [i] : []))).toEqual([0, 999]);
  });

  it.each([[0x30, 0x18, 'è'], [0x0C, 0x18, 'é'], [0x18, 0x24, 'ê'], [0x66, 0x00, 'ë']])(
    'reads an e whose top rows are %i and %i as %s', (first, second, letter) => {
      const p = page();
      p.put(0, 0, [first, second, ...E.slice(2)]);
      expect(p.read().text[0]).toBe(letter);
    });

  it('reads ç, which is after the last ASCII character', () => {
    const p = page();
    p.put(0, 0, CEDILLA);
    expect(p.read().text[0]).toBe('ç');
  });

  it('reads inverse video, in the colour of the unset pixels', () => {
    const p = page();
    p.put(3, 0, inverted(A), 0x12);
    const { text, html, paper } = p.read();
    expect(text[3]).toBe('A');
    expect(html).toContain('<span style="color:#0000ff">A</span>');
    expect([paper[2], paper[3]]).toEqual([0, 1]);
  });

  it('reads a letter the cursor is on, plain and inverse', () => {
    const p = page();
    const under = [...A.slice(0, 7), 0xFF];
    p.put(0, 0, under);
    p.put(1, 0, inverted(under));
    expect(p.read().text.slice(0, 2)).toBe('AA');
  });

  it('gives a letter the colour most of its drawn strips have', () => {
    const p = page();
    // The bottom strip has nothing drawn, so its colour does not count.
    p.put(0, 0, A, [0x20, 0x20, 0x20, 0x10, 0x10, 0x10, 0x10, 0x20]);
    expect(p.read().html).toContain('<span style="color:#ff0000">A</span>');
  });

  it('leaves out what cannot be seen: a letter in the colour of its paper', () => {
    const p = page();
    p.put(0, 0, A, 0x11);
    const { text, mask } = p.read();
    expect([text[0], mask[0]]).toEqual([' ', false]);
  });

  it('leaves solid blocks and drawings on the picture', () => {
    const p = page();
    p.put(0, 0, SOLID);
    p.put(1, 0, [1, 2, 3, 4, 5, 6, 7, 8]);
    const { text, mask } = p.read();
    expect([text.slice(0, 2), mask[0], mask[1]]).toEqual(['  ', false, false]);
  });

  it("reads a program's own characters, then the ROM's", () => {
    const STAR = [0x00, 0x54, 0x38, 0x7C, 0x38, 0x54, 0x00, 0x00];
    const p = page(fontOf({ 0x41: STAR }), ROM);
    p.put(0, 0, STAR);
    p.put(1, 0, A);
    expect(p.read().text.slice(0, 2)).toBe('AA');
  });

  it('never gives the overlay a background, which would cut letter tails', () => {
    const p = page();
    p.put(0, 0, inverted(A), 0x12);
    expect(p.read().html).not.toMatch(/background/);
  });
});
