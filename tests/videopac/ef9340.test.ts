/**
 * The EF9340 and EF9341 against Thomson's data sheet of 1981: the mailbox and its
 * timing, the page's addresses, and a cell's picture for each attribute.
 *
 * The page starts at half-dot 15 of line 5, as in the G7400. A is 001C2222223E2222
 * 0000 on page 26, ten slices with bit 0 on the left, so its top line is blank and
 * its next is dots 2 to 4.
 */

import { describe, expect, it } from 'vitest';
import {
  DOT_SHOWN, Ef9340, pageAddress, R_50HZ, R_BLINK, R_BOXING, R_CONCEAL, R_CURSOR, R_ON, R_SERVICE_ROW,
} from '@/machines/videopac/ef9340.ts';
import { ef9341CharacterSet } from '@/machines/videopac/ef9341-charset.ts';
import { crc32 } from '@/utils/crc32.ts';

const PER_LINE = 456, LINES = 313, LEFT = 15, TOP = 5;
const [ROW, SET_Y, SET_X, NEXT, MODE, DISPLAY, ORIGIN] = [0, 1, 2, 3, 4, 5, 6];
const RED = 1, GREEN = 2, BLUE = 4, WHITE = 7;
const STABLE = 8, TALL = 0x10, WIDE = 0x20, REVERSE = 0x40, MOSAIC = 0x80;
const A = 0x41, FULL = 0x7F, UNDERSCORED_DELIMITER = 0x84;
const ON = R_ON | R_50HZ;

function make() {
  const chip = new Ef9340({ halfDotsPerLine: PER_LINE, linesPerFrame: LINES, width: 366, left: LEFT, top: TOP });
  let now = 0;
  /** Send TA and TB, and wait for the transfer. */
  const send = (command: boolean, ta: number, tb: number): void => {
    chip.write(command, false, ta, now);
    chip.write(command, true, tb, now);
    now += 400;
    chip.runTo(now);
    if (chip.busy) throw new Error('still busy');
  };
  const command = (code: number, ta = 0): void => send(true, ta, code << 5);
  const t = {
    chip, command,
    get now() { return now; },
    data: (ta: number, tb: number) => send(false, ta, tb),
    put: (x: number, y: number, ...cells: (readonly [number, number])[]) => {
      command(ROW, y);
      command(SET_X, x);
      for (const [a, b] of cells) send(false, a, b);
    },
    /** Eight dots of cell `x` on line `v` of the page, in the next frame. */
    cell: (x: number, v: number): number[] => {
      const frame = PER_LINE * LINES;
      now = (Math.floor(now / frame) + 1) * frame + (TOP + v) * PER_LINE + 366;
      chip.runTo(now);
      return [...chip.line.subarray(LEFT + x * 8, LEFT + x * 8 + 8)];
    },
  };
  return t;
}

/** Eight dots from a picture: `#` in `fore`, `.` in `back`. */
const dots = (picture: string, fore: number, back = 0): number[] =>
  [...picture].map(ch => DOT_SHOWN | (ch === '#' ? fore : back));

/** The first row under the service row starts on this line. */
const ROW_0 = 10;

describe('EF9341 character set', () => {
  it('is the chip\'s own, by its published CRC', () => {
    expect(crc32(ef9341CharacterSet())).toBe(0x8DE85988);
  });
});

describe('EF9340 page memory', () => {
  it('gives each of the 25 rows of 40 cells a place of its own', () => {
    const rows = [...Array.from({ length: 24 }, (_, y) => y), 31];
    const places = new Set(rows.flatMap(y => Array.from({ length: 40 }, (_, x) => pageAddress(x, y))));
    expect(places.size).toBe(1000);
    expect(Math.max(...places)).toBeLessThan(0x400);
  });

  it('puts columns 32 to 39 in the last quarter', () => {
    expect([pageAddress(31, 23), pageAddress(39, 0), pageAddress(39, 23), pageAddress(0, 31)])
      .toEqual([0x2FF, 0x307, 0x3F7, 0x318]);
  });

  it('runs from the end of a row to the next, and from row 23 and the service row to row 0', () => {
    const t = make();
    for (const [from, to] of [[4, 5], [23, 0], [31, 0]]) {
      t.command(ROW, from);
      t.command(SET_X, 39);
      t.data(0, A);
      expect([t.chip.x, t.chip.y]).toEqual([0, to]);
    }
  });

  it('leaves the cursor alone in the two modes that say so', () => {
    const t = make();
    t.command(MODE, 2 << 5);
    t.data(RED, A);
    expect([t.chip.x, t.chip.codes[pageAddress(0, 0)]]).toEqual([0, A]);
    t.command(NEXT);
    t.command(SET_Y, 7);
    expect([t.chip.x, t.chip.y]).toEqual([1, 7]);
  });

  it('reads a cell behind: a read of TB gives the last one and asks for the next', () => {
    const t = make();
    t.put(0, 0, [1, 0x41], [2, 0x42]);
    t.command(ROW, 0);
    t.command(MODE, 1 << 5);
    t.chip.read(false, true, t.now);
    expect(t.chip.read(true, false, t.now)).toBe(0x80);
    expect(t.chip.read(true, false, t.now + 32)).toBe(0);
    expect([t.chip.read(false, false, t.now + 32), t.chip.read(false, true, t.now + 32)]).toEqual([1, 0x41]);
    expect([t.chip.read(false, false, t.now + 64), t.chip.read(false, true, t.now + 64)]).toEqual([2, 0x42]);
  });
});

describe('EF9340 access time', () => {
  /** The half-dot a request at `h` of line `line` is done by, from the line's start. */
  function done(display: number, line: number, h: number): number {
    const t = make();
    t.command(DISPLAY, display);
    const start = (LINES + line) * PER_LINE;
    t.chip.write(true, true, NEXT << 5, start + h);
    let at = h;
    while (t.chip.read(true, false, start + at) !== 0) at++;
    return at;
  }
  const FREE = LEFT - 8 + 40 * 8;

  it('is four cells while the page is not being read', () => {
    expect(done(0, 100, 100)).toBe(132);
    expect(done(ON, 100, FREE + 10)).toBe(FREE + 42);
    expect(done(ON, TOP + 250, 100)).toBe(132);
  });

  it('waits for the end of a line that is on the screen', () => {
    expect(done(ON, TOP, 100)).toBe(FREE + 32);
    expect(done(ON, TOP + 249, 100)).toBe(FREE + 32);
  });

  it('has 210 lines to wait for at 60 Hz', () => {
    expect([done(R_ON, TOP + 209, 100), done(R_ON, TOP + 210, 100)]).toEqual([FREE + 32, 132]);
  });
});

describe('EF9340 picture', () => {
  function page(display: number, ...cells: (readonly [number, number])[]) {
    const t = make();
    t.command(DISPLAY, display);
    t.put(0, 0, ...cells);
    // Move the cursor off them.
    t.command(ROW, 20);
    return t;
  }

  it('is off, and gives no picture to mix, while R0 is low', () => {
    expect(page(R_50HZ, [WHITE, A]).cell(0, ROW_0 + 1)).toEqual(Array(8).fill(0));
  });

  it('shows a letter on the background of the last delimiter', () => {
    const t = page(ON, [WHITE, A], [BLUE << 4 | RED, 0x80], [GREEN, A]);
    expect(t.cell(0, ROW_0 + 1)).toEqual(dots('..###...', WHITE));
    expect(t.cell(1, ROW_0 + 1)).toEqual(dots('########', RED));
    expect(t.cell(2, ROW_0 + 1)).toEqual(dots('..###...', GREEN, BLUE));
    expect(t.cell(2, ROW_0)).toEqual(dots('........', GREEN, BLUE));
  });

  it('gives a mosaic both of its colours, and leaves its background to the letters after it', () => {
    // $41 is the top left and the middle right of 2 × 3 blocks... bit 0 is the top left.
    const t = page(ON, [MOSAIC | GREEN << 4 | RED, 0x41], [WHITE, A]);
    expect(t.cell(0, ROW_0)).toEqual(dots('####....', RED, GREEN));
    expect(t.cell(1, ROW_0)).toEqual(dots('........', WHITE, GREEN));
  });

  it('underlines on the last line of a row', () => {
    const t = page(ON, [WHITE, UNDERSCORED_DELIMITER], [WHITE, A]);
    expect(t.cell(1, ROW_0 + 9)).toEqual(dots('########', WHITE));
    expect(t.cell(1, ROW_0 + 8)).toEqual(dots('........', WHITE));
  });

  it('reverses a letter', () => {
    expect(page(ON, [REVERSE | WHITE, A]).cell(0, ROW_0 + 1)).toEqual(dots('##...###', WHITE));
  });

  it('shows the top of a tall letter on one row and its foot on the next', () => {
    const t = page(ON);
    t.put(0, 0, [TALL | WHITE, A]);
    t.put(0, 1, [TALL | WHITE, A]);
    t.command(ROW, 20);
    // Slice 0 three times, 1 to 8 twice and 9 once: slice 6, A's bar, is lines 13 and 14.
    const bar = dots('.#####..', WHITE);
    const shown = Array.from({ length: 20 }, (_, v) => v).filter(v => t.cell(0, ROW_0 + v).join() === bar.join());
    expect(shown).toEqual([11, 12]);
  });

  it('shows the two halves of a wide letter in two cells', () => {
    const t = page(ON, [WIDE | WHITE, A], [WIDE | WHITE, A], [WHITE, A]);
    expect([...t.cell(0, ROW_0 + 1), ...t.cell(1, ROW_0 + 1)]).toEqual(dots('....######......', WHITE));
    expect(t.cell(2, ROW_0 + 1)).toEqual(dots('..###...', WHITE));
  });

  it('conceals to the next delimiter, when R2 allows it', () => {
    const cells = [[WHITE, 0x81], [WHITE, A], [WHITE, 0x80], [WHITE, A]] as const;
    const blank = dots('........', WHITE);
    expect(page(ON | R_CONCEAL, ...cells).cell(1, ROW_0 + 1)).toEqual(blank);
    expect(page(ON | R_CONCEAL, ...cells).cell(3, ROW_0 + 1)).toEqual(dots('..###...', WHITE));
    expect(page(ON, ...cells).cell(1, ROW_0 + 1)).toEqual(dots('..###...', WHITE));
  });

  it('shows only what is in a box, with R1, and half of each delimiter at its ends', () => {
    const t = page(ON | R_BOXING, [WHITE, A], [RED, 0x82], [WHITE, A], [RED, 0x80], [WHITE, A]);
    expect(t.cell(0, ROW_0 + 1)).toEqual(Array(8).fill(0));
    expect(t.cell(1, ROW_0)).toEqual([0, 0, 0, 0, 9, 9, 9, 9]);
    expect(t.cell(2, ROW_0 + 1)).toEqual(dots('..###...', WHITE));
    expect(t.cell(3, ROW_0)).toEqual([9, 9, 9, 9, 0, 0, 0, 0]);
    expect(t.cell(4, ROW_0 + 1)).toEqual(Array(8).fill(0));
  });

  it('blinks a letter that is not stable once in two seconds, a reversed one the other way', () => {
    const t = page(ON | R_BLINK, [WHITE, A], [STABLE | WHITE, A], [REVERSE | WHITE, A]);
    const [plain, stable, reversed] = [0, 1, 2].map(() => [] as string[]);
    for (let frame = 0; frame < 200; frame++) {
      plain.push(t.cell(0, ROW_0 + 1).join());
      stable.push([...t.chip.line.subarray(LEFT + 8, LEFT + 16)].join());
      reversed.push([...t.chip.line.subarray(LEFT + 16, LEFT + 24)].join());
    }
    const letter = dots('..###...', WHITE).join(), blank = dots('........', WHITE).join();
    expect([plain.filter(p => p === letter).length, plain.filter(p => p === blank).length]).toEqual([100, 100]);
    expect(new Set(stable)).toEqual(new Set([letter]));
    // Reversed it is a solid cell or the letter cut out of one, and never when the plain one shows.
    const cut = dots('##...###', WHITE).join();
    expect(reversed.every((r, i) => (r === cut) === (plain[i] === blank))).toBe(true);
  });

  it('complements the cell at the cursor', () => {
    const t = page(ON | R_CURSOR, [WHITE, A]);
    t.command(ROW, 0);
    expect(t.cell(0, ROW_0 + 1)).toEqual(dots('##...###', WHITE));
  });

  it('shows row 31 over the rest, or black without R3', () => {
    const t = page(ON | R_SERVICE_ROW);
    t.put(0, 31, [WHITE, FULL]);
    expect(t.cell(0, 0)).toEqual(dots('########', WHITE));
    expect(t.cell(0, ROW_0)).toEqual(dots('........', WHITE));
    t.command(DISPLAY, ON);
    expect(t.cell(0, 0)).toEqual(dots('........', WHITE));
  });

  it('starts at the row in Y0 and comes round to row 0 after row 23', () => {
    const t = page(ON, [WHITE, FULL]);
    t.command(ORIGIN, 22);
    expect([20, 30, 40].map(v => t.cell(0, v)[0] & 7)).toEqual([0, WHITE, 0]);
  });

  it('shows each line twice when zoomed, and rows of twenty', () => {
    const t = page(ON);
    t.put(0, 0, [WHITE, A]);
    t.put(0, 1, [WHITE, FULL]);
    t.command(ORIGIN, 0x20);
    const top = Array.from({ length: 22 }, (_, i) => t.cell(0, ROW_0 + i)).map(c => c.filter(d => (d & 7) !== 0).length);
    // A's slices have 0 3 2 2 2 5 2 2 0 0 dots.
    expect(top).toEqual([0, 0, 3, 3, 2, 2, 2, 2, 2, 2, 5, 5, 2, 2, 2, 2, 0, 0, 0, 0, 8, 8]);
  });
});

describe('EF9340 with characters of the program\'s own', () => {
  it('takes them a slice at a time, comes round after the tenth, and shows them', () => {
    const t = make();
    t.command(DISPLAY, ON);
    t.put(0, 0, [RED, 0xA5]);
    t.command(ROW, 0);
    t.command(MODE, 4 << 5);
    for (let slice = 0; slice < 10; slice++) t.data(1 << (slice % 8), 0xA5);
    expect(t.chip.m).toBe(4 << 5);
    t.command(ROW, 20);
    expect([0, 7, 9].map(v => t.cell(0, ROW_0 + v).findIndex(d => (d & 7) === RED))).toEqual([0, 7, 1]);
  });

  it('keeps every slice of all 192 characters apart', () => {
    const t = make();
    const chars = [0, 0x80].flatMap(a => Array.from({ length: 96 }, (_, i) => [a, 0xA0 + i] as const));
    // Each slice gets a number of its own; two passes tell 1920 apart.
    for (const pass of [0, 8]) {
      let n = 0;
      for (const phase of ['write', 'read']) {
        n = 0;
        for (const [a, b] of chars) {
          t.command(MODE, 0);
          t.put(0, 0, [a, b]);
          t.command(ROW, 0);
          t.command(MODE, (phase === 'write' ? 4 : 5) << 5);
          for (let slice = 0; slice < 10; slice++, n++) {
            const want = (n >> pass) & 0xFF;
            t.data(want, b);
            if (phase === 'read' && t.chip.read(false, false, t.now) !== want) {
              throw new Error(`$${b.toString(16)} slice ${slice} was overwritten`);
            }
          }
        }
      }
      expect(n).toBe(1920);
    }
  });
});
