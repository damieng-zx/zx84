/**
 * The 8244/8245 against Daniel Boris's Odyssey 2 Technical Specs, the G7000
 * service manual, and the measured positions noted in MAME's i8244 driver.
 *
 * Positions are worked out by hand: a dot is two half-dots; an object with X
 * register x starts at half-dot (x + 5) × 2; the grid's corner is at half-dot 26
 * on line 24, its cells 32 half-dots by 24 lines.
 */

import { describe, it, expect } from 'vitest';
import { characterSet } from '@/machines/videopac/charset.ts';
import { NTSC_TIMING, PAL_TIMING, type VideopacTiming } from '@/machines/videopac/constants.ts';
import { CTRL_DISPLAY, CTRL_DOTS, CTRL_FILL, CTRL_GRID, CTRL_STROBE, Vdc } from '@/machines/videopac/vdc.ts';
import { crc32 } from '@/utils/crc32.ts';

const BLOCK = 47;
const SPACE = 12;

function make(timing: VideopacTiming = PAL_TIMING) {
  const vdc = new Vdc(timing);
  // A character set of our own: 47 is solid, all others blank but for a bar down
  // the left of each row whose number is in the shape's own index.
  vdc.charset = new Uint8Array(512);
  vdc.charset.fill(0xFF, BLOCK * 8, BLOCK * 8 + 7);
  const perLine = timing.halfDotsPerLine;
  const first = timing.ntsc ? 1 : 0;
  const at = (line: number, h: number): number => line * perLine + h;
  return {
    vdc, at,
    set: (...pairs: [number, number][]) => { for (const [reg, val] of pairs) vdc.write(reg, val, 0); },
    /** Draw one frame. */
    frame: () => vdc.runTo(vdc.frameStart + timing.frame),
    /** Half-dots of `line` that are not background, as [from, to, colour]. */
    runs: (line: number, back = 0): number[][] => {
      const row = vdc.dots.subarray((line - first) * vdc.width, (line - first + 1) * vdc.width);
      const out: number[][] = [];
      for (let h = 0; h < row.length; h++) {
        if (row[h] === back) continue;
        const last = out.at(-1);
        if (last && last[1] === h && last[2] === row[h]) last[1]++;
        else out.push([h, h + 1, row[h]]);
      }
      return out;
    },
  };
}

/** The pointer that shows `shape` from its top row at line `y`. */
const pointer = (shape: number, y: number): [lo: number, bit8: number] => {
  const p = (shape * 8 - (y >> 1)) & 0x1FF;
  return [p & 0xFF, p >> 8];
};

const linesWith = (m: ReturnType<typeof make>, lo: number, hi: number): number[] =>
  Array.from({ length: hi - lo }, (_, i) => lo + i).filter(line => m.runs(line).length > 0);

describe('8245 sprites', () => {
  it('draws bit 0 on the left, two half-dots and two lines to a dot', () => {
    const m = make();
    // Colour bits 3-5 = red + green, and sprites are always bright: 8 + 3.
    m.set([0x00, 100], [0x01, 20], [0x02, 3 << 3], [0x80, 0b0000_0101], [0x87, 0x80], [0xA0, CTRL_DISPLAY]);
    m.frame();
    for (const line of [100, 101]) expect(m.runs(line)).toEqual([[50, 52, 11], [54, 56, 11]]);
    expect(m.runs(99)).toEqual([]);
    expect(m.runs(102)).toEqual([]);
    for (const line of [114, 115]) expect(m.runs(line)).toEqual([[64, 66, 11]]);
    expect(m.runs(116)).toEqual([]);
  });

  it('starts on an odd line when told to', () => {
    const m = make();
    m.set([0x00, 101], [0x80, 1], [0x02, 8], [0xA0, CTRL_DISPLAY]);
    m.frame();
    expect(linesWith(m, 95, 110)).toEqual([101, 102]);
  });

  it('starts part-way through its first line, but on no later one', () => {
    for (const [line, lines] of [[100, [101]], [101, []]] as const) {
      const m = make();
      m.set([0x00, 100], [0x01, 20], [0x02, 8], [0x80, 1]);
      m.vdc.write(0xA0, CTRL_DISPLAY, m.at(line, 200));
      m.frame();
      expect(linesWith(m, 95, 120)).toEqual(lines);
    }
  });

  it('doubles both ways with bit 2', () => {
    const m = make();
    m.set([0x04, 60], [0x05, 10], [0x06, 0x0C], [0x88, 0x81], [0x8F, 0x01], [0xA0, CTRL_DISPLAY]);
    m.frame();
    expect(m.runs(63)).toEqual([[30, 34, 9], [58, 62, 9]]);
    expect(m.runs(64)).toEqual([]);
    expect(m.runs(91)).toEqual([[30, 34, 9]]);
    expect(m.runs(92)).toEqual([]);
  });

  // Boris 4.3.1: bit 0 shifts the sprite, bit 1 its even rows. With both set the
  // even rows are back where they were, which leaves the odd rows shifted.
  it.each([
    [0, 30, 30], [1, 31, 31], [2, 31, 30], [3, 30, 31],
    [4, 30, 30], [5, 32, 32], [6, 32, 30], [7, 30, 32],
  ])('attribute %i starts its even rows at %i and odd ones at %i', (attr, even, odd) => {
    const m = make();
    m.set([0x00, 60], [0x01, 10], [0x02, attr | 8], [0x80, 1], [0x81, 1], [0xA0, CTRL_DISPLAY]);
    m.frame();
    const row = attr & 4 ? 4 : 2;
    expect([m.runs(60)[0][0], m.runs(60 + row)[0][0]]).toEqual([even, odd]);
  });

  it('puts sprite 0 in front', () => {
    const m = make();
    for (let i = 0; i < 4; i++) m.set([i * 4, 60], [i * 4 + 1, 10], [i * 4 + 2, (i + 1) << 3], [0x80 + i * 8, 1]);
    m.set([0xA0, CTRL_DISPLAY]);
    m.frame();
    expect(m.runs(60)).toEqual([[30, 32, 9]]);
  });
});

describe('8245 characters', () => {
  // The CRC published for a dump of the ROM inside the chip.
  it('has the shapes of the real one', () => {
    expect(crc32(characterSet())).toBe(0xB46A3F31);
  });

  it('shows seven rows of two lines each', () => {
    const m = make();
    const [lo, bit8] = pointer(BLOCK, 60);
    m.set([0x10, 60], [0x11, 10], [0x12, lo], [0x13, (4 << 1) | bit8], [0xA0, CTRL_DISPLAY]);
    m.frame();
    expect(linesWith(m, 40, 100)).toEqual(Array.from({ length: 14 }, (_, i) => 60 + i));
    expect(m.runs(60)).toEqual([[30, 46, 12]]);
  });

  it('starts part-way into a shape when the pointer is further on, and still ends with it', () => {
    const m = make();
    const [lo, bit8] = pointer(BLOCK, 60);
    m.set([0x10, 60], [0x11, 10], [0x12, lo + 3], [0x13, 2 | bit8], [0xA0, CTRL_DISPLAY]);
    m.frame();
    expect(linesWith(m, 40, 100)).toEqual([60, 61, 62, 63, 64, 65, 66, 67]);
  });

  it('started on the last row of a shape, goes on through the next one', () => {
    const m = make();
    const [lo, bit8] = pointer(BLOCK, 60);
    m.set([0x10, 60], [0x11, 10], [0x12, lo - 1], [0x13, 2 | bit8], [0xA0, CTRL_DISPLAY]);
    m.frame();
    expect(linesWith(m, 40, 100)).toEqual(Array.from({ length: 14 }, (_, i) => 62 + i));
  });

  it('has no bit 0 in Y', () => {
    const m = make();
    const [lo, bit8] = pointer(BLOCK, 60);
    m.set([0x10, 61], [0x12, lo], [0x13, 2 | bit8]);
    expect(m.vdc.peek(0x10)).toBe(60);
  });

  it('spaces a row of four by a character, and ends them all with the fourth', () => {
    const m = make();
    const [lo, bit8] = pointer(BLOCK, 60);
    // Three solid characters, and a fourth that starts three rows in.
    const [space] = pointer(SPACE, 60);
    for (let i = 0; i < 4; i++) m.set([0x42 + i * 4, i < 3 ? lo : space + 3], [0x43 + i * 4, 2 | (i < 3 ? bit8 : 0)]);
    m.set([0x4C, 60], [0x4D, 10], [0xA0, CTRL_DISPLAY]);
    m.frame();
    expect(m.runs(60)).toEqual([[30, 46, 9], [62, 78, 9], [94, 110, 9]]);
    expect(linesWith(m, 40, 100)).toEqual([60, 61, 62, 63, 64, 65, 66, 67]);
  });

  it.each([[NTSC_TIMING, 0x0C, false], [NTSC_TIMING, 0x0E, true], [PAL_TIMING, 0x0C, true]])(
    'near the top of the picture (case %#)', (timing, y, shown) => {
      const m = make(timing);
      const [lo, bit8] = pointer(BLOCK, y);
      m.set([0x10, y], [0x11, 10], [0x12, lo], [0x13, 2 | bit8], [0xA0, CTRL_DISPLAY]);
      m.frame();
      expect(m.runs(y).length > 0).toBe(shown);
    });

  // Dynasty turns the display on three quarters of the way through the first line
  // of five of its eight rows, and expects to see them. A row of a character is a
  // pair of lines, so the second line of the pair will do as well.
  it.each([
    ['before it on its first line', 60, 20, 60],
    ['after it on its first line', 60, 340, 61],
    ['after it on the second line of the pair', 61, 340, 62],
    ['on the line after the pair', 62, 0, null],
  ] as const)('and the display turned on %s', (_, line, h, from) => {
    const m = make();
    const [lo, bit8] = pointer(BLOCK, 60);
    m.set([0x10, 60], [0x11, 10], [0x12, lo], [0x13, 2 | bit8]);
    m.vdc.write(0xA0, CTRL_DISPLAY, m.at(line, h));
    m.frame();
    // Seven rows of two lines, from line 60: the last is line 73.
    expect(linesWith(m, 50, 90)).toEqual(from === null ? [] : Array.from({ length: 74 - from }, (_, i) => from + i));
  });

  it('runs past its end if the display is off when the end comes', () => {
    // Backgammon's trick. The end is due on line 74; the display is off from line
    // 73 to 75, and the pointer is moved on so that the solid shape comes round
    // again from line 76.
    const m = make();
    const [lo, bit8] = pointer(BLOCK, 60);
    m.set([0x10, 60], [0x11, 10], [0x12, lo], [0x13, 2 | bit8], [0xA0, CTRL_DISPLAY]);
    m.vdc.write(0xA0, 0, m.at(73, 0));
    const [again, bit8Again] = pointer(BLOCK, 76);
    m.vdc.write(0x12, again, m.at(74, 0));
    m.vdc.write(0x13, 4 | bit8Again, m.at(74, 0));
    m.vdc.write(0xA0, CTRL_DISPLAY, m.at(75, 400));
    m.frame();
    expect(m.runs(72)).toEqual([[30, 46, 9]]);
    expect(linesWith(m, 73, 120)).toEqual(Array.from({ length: 14 }, (_, i) => 76 + i));
    expect(m.runs(76)).toEqual([[30, 46, 10]]);
  });
});

describe('8245 grid and background', () => {
  it('puts each line of the grid in its place', () => {
    const m = make();
    // Top line of column 0; bottom line of column 8; left edge of row 7.
    m.set([0xC0, 0x01], [0xD8, 0x01], [0xE0, 0x80], [0xA3, 0x04], [0xA0, CTRL_GRID]);
    m.frame();
    // Bit 2 of the colour register is red.
    for (const line of [24, 25, 26]) expect(m.runs(line)).toEqual([[26, 62, 1]]);
    expect(m.runs(23)).toEqual([]);
    expect(m.runs(27)).toEqual([]);
    expect(m.runs(191)).toEqual([]);
    expect(m.runs(192)).toEqual([[26, 30, 1]]);
    expect(m.runs(215)).toEqual([[26, 30, 1]]);
    for (const line of [216, 217, 218]) expect(m.runs(line)).toEqual([[282, 318, 1]]);
    expect(m.runs(219)).toEqual([]);
  });

  it('fills the cell to the right of a vertical', () => {
    const m = make();
    m.set([0xE1, 0x02], [0xA3, 0x41], [0xA0, CTRL_GRID | CTRL_FILL]);
    m.frame();
    // Bit 6 is bright, bit 0 blue: 8 + 4.
    expect(m.runs(48)).toEqual([[58, 90, 12]]);
    expect(m.runs(71)).toEqual([[58, 90, 12]]);
    expect(m.runs(72)).toEqual([]);
  });

  it('dots every crossing', () => {
    const m = make();
    m.set([0xA3, 0x02], [0xA0, CTRL_GRID | CTRL_DOTS]);
    m.frame();
    const dots = Array.from({ length: 10 }, (_, i) => [26 + i * 32, 30 + i * 32, 2]);
    expect(m.runs(24)).toEqual(dots);
    expect(m.runs(218)).toEqual(dots);
    expect(m.runs(27)).toEqual([]);
  });

  it.each([[0x20, 1], [0x10, 2], [0x08, 4]])('background $%s is colour %i', (reg, colour) => {
    const m = make();
    m.set([0xA3, reg]);
    m.frame();
    expect(m.vdc.dots[0]).toBe(colour);
  });

  it('changes colour from the half-dot of the write', () => {
    const m = make();
    m.vdc.write(0xA3, 0x20, m.at(50, 123));
    m.vdc.write(0xA3, 0x00, m.at(50, 200));
    m.frame();
    expect(m.runs(50)).toEqual([[123, 200, 1]]);
    expect(m.runs(51)).toEqual([]);
  });

  it('draws the same however the line is cut up', () => {
    const scene = (cuts: boolean): Uint8Array => {
      const m = make();
      const [lo, bit8] = pointer(BLOCK, 60);
      m.set([0x00, 62], [0x01, 14], [0x02, 0x0D], [0x80, 0x5A], [0x10, 60], [0x11, 10], [0x12, lo], [0x13, 2 | bit8],
        [0xC1, 0xFF], [0xE0, 0xFF], [0xE1, 0xFF], [0xA3, 0x13], [0xA0, CTRL_GRID | CTRL_DISPLAY | CTRL_FILL]);
      if (cuts) for (let t = 0; t < 100 * 456; t += 7) m.vdc.runTo(t);
      m.frame();
      return m.vdc.dots.slice();
    };
    expect(scene(true)).toEqual(scene(false));
  });
});

describe('8245 registers', () => {
  it('keeps the CPU from objects while they are shown, but not from sprite shapes', () => {
    const { vdc } = make();
    vdc.write(0x01, 0x55, 0);
    vdc.write(0xA0, CTRL_DISPLAY, 0);
    vdc.write(0x01, 0x66, 0);
    vdc.write(0x80, 0x77, 0);
    expect(vdc.read(0x01, 0)).toBe(0);
    expect(vdc.read(0x80, 0)).toBe(0x77);
    vdc.write(0xA0, 0, 0);
    expect(vdc.read(0x01, 0)).toBe(0x55);
  });

  it('keeps the CPU from the grid while that is shown', () => {
    const { vdc } = make();
    vdc.write(0xC0, 0x55, 0);
    vdc.write(0xA0, CTRL_GRID, 0);
    vdc.write(0xC0, 0x66, 0);
    expect(vdc.read(0xC0, 0)).toBe(0);
    vdc.write(0xA0, CTRL_DISPLAY, 0);
    expect(vdc.read(0xC0, 0)).toBe(0x55);
  });

  it('has one X and Y for a row of four, and repeats $A0 at $B0', () => {
    const { vdc } = make();
    vdc.write(0x7D, 0x42, 0);
    expect([0x71, 0x75, 0x79, 0x7D].map(r => vdc.read(r, 0))).toEqual([0x42, 0x42, 0x42, 0x42]);
    vdc.write(0x72, 1, 0);
    expect(vdc.read(0x76, 0)).toBe(0);
    vdc.write(0xB0, CTRL_GRID, 0);
    expect(vdc.read(0xA0, 0)).toBe(CTRL_GRID);
  });

  it('follows the beam, and latches it when the strobe bit falls', () => {
    const { vdc, at } = make();
    vdc.write(0xA0, CTRL_STROBE, 0);
    expect(vdc.read(0xA5, at(100, 301))).toBe(150);
    expect(vdc.read(0xA4, at(100, 413))).toBe(100);
    expect(vdc.read(0xA4, at(100, 414))).toBe(101);
    vdc.write(0xA0, 0, at(120, 80));
    expect([vdc.read(0xA4, at(130, 0)), vdc.read(0xA5, at(131, 0))]).toEqual([120, 40]);
  });

  it('raises its interrupt at the end of line 242, and a status read drops it', () => {
    const { vdc, at } = make();
    vdc.runTo(at(242, 365));
    expect(vdc.irq).toBe(false);
    vdc.runTo(at(242, 366));
    expect(vdc.irq).toBe(true);
    expect(vdc.read(0xA1, at(243, 0)) & 0x08).toBe(0x08);
    expect(vdc.irq).toBe(false);
    expect(vdc.read(0xA1, at(243, 0)) & 0x08).toBe(0);
  });
});

describe('8245 collisions', () => {
  const SPRITE = [0x01, 0x02, 0x04, 0x08];
  /** Sprites 0 and 1 on one dot, sprite 2 elsewhere. */
  function pair(watch: number, x1 = 10) {
    const m = make();
    m.set([0x00, 60], [0x01, 10], [0x80, 1], [0x04, 60], [0x05, x1], [0x88, 1], [0x08, 90], [0x09, 10], [0x90, 1],
      [0xA2, watch], [0xA0, CTRL_DISPLAY]);
    return m;
  }

  it('reports what touched the object watched, not the object itself', () => {
    const m = pair(SPRITE[0]);
    expect(m.vdc.read(0xA2, m.at(60, 30))).toBe(0);
    expect(m.vdc.read(0xA2, m.at(60, 31))).toBe(SPRITE[1]);
  });

  it('reports both when both are watched, and nothing when neither is', () => {
    const both = pair(SPRITE[0] | SPRITE[1]);
    both.frame();
    expect(both.vdc.read(0xA2, both.vdc.frameStart)).toBe(SPRITE[0] | SPRITE[1]);
    const neither = pair(SPRITE[2]);
    neither.frame();
    expect(neither.vdc.read(0xA2, neither.vdc.frameStart)).toBe(0);
  });

  it('forgets once read', () => {
    const m = pair(SPRITE[0]);
    m.vdc.read(0xA2, m.at(70, 0));
    expect(m.vdc.read(0xA2, m.at(71, 0))).toBe(0);
  });

  it('two sprites side by side do not touch', () => {
    const m = pair(SPRITE[0], 11);
    m.frame();
    expect(m.vdc.peek(0xA2)).toBe(0);
  });

  it.each([
    // The vertical at 26 to 29. A sprite at half-dot 30 is just to its right.
    ['a sprite just right of the grid touches it', 10, 0, 0x01],
    ['a doubled one does not', 10, 4, 0],
    ['nor one a dot further on', 11, 0, 0],
  ])('%s', (_name, x, attr, want) => {
    const m = make();
    m.set([0xE0, 0xFF], [0x00, 60], [0x01, x], [0x02, attr], [0x80, 1], [0xA2, 0x10], [0xA0, CTRL_DISPLAY | CTRL_GRID]);
    m.frame();
    expect(m.vdc.peek(0xA2)).toBe(want);
  });

  it('flags characters whose cells overlap, blank dots or not', () => {
    const m = make();
    const [lo, bit8] = pointer(SPACE, 60);
    // The rest below the picture, or they would all overlap at the top left.
    for (let base = 0x10; base < 0x80; base += base < 0x40 ? 4 : 16) m.set([base, 0xF8]);
    m.set([0x10, 60], [0x11, 10], [0x12, lo], [0x13, bit8], [0x14, 60], [0x15, 17], [0x16, lo], [0x17, bit8], [0xA0, CTRL_DISPLAY]);
    m.frame();
    expect(m.vdc.peek(0xA1) & 0x80).toBe(0x80);
    m.set([0xA0, 0]);
    m.vdc.write(0x15, 18, m.vdc.frameStart);
    m.vdc.write(0xA0, CTRL_DISPLAY, m.vdc.frameStart);
    m.vdc.read(0xA1, m.vdc.frameStart);
    m.frame();
    expect(m.vdc.peek(0xA1) & 0x80).toBe(0);
  });
});
