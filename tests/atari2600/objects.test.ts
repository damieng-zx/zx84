/**
 * The TIA's players, missiles and ball, through programs of our own.
 *
 * Where the numbers come from:
 *  - Towers: Andrew Towers, "Atari 2600 TIA Hardware Notes" v1.0: the table of
 *    CPU cycle against player pixel, the copies, the HMOVE counts and the
 *    HMOVE at the end of the line.
 *  - the TIA schematics, by the study of them named in docs/plans/atari-2600.md.
 *  - No$2600: the "Atari 2600 Specifications" for positions in blanking, the
 *    middle of a player, the priorities and the collision bits.
 */

import { describe, expect, it } from 'vitest';
import type { Atari2600Machine } from '@/machines/atari2600/atari2600-machine.ts';
import {
  boot, COLUBK, COLUP0, COLUP1, COLUPF, CTRLPF, everyLine, lda, PF0, PF1, PF2, row, sta, VBLANK,
  wait, WSYNC,
} from './program.ts';

const NUSIZ0 = 0x04, NUSIZ1 = 0x05, REFP0 = 0x0B;
const RESP0 = 0x10, RESP1 = 0x11, RESM0 = 0x12, RESM1 = 0x13, RESBL = 0x14;
const GRP0 = 0x1B, GRP1 = 0x1C, ENAM0 = 0x1D, ENAM1 = 0x1E, ENABL = 0x1F;
const HMP0 = 0x20, HMM0 = 0x22, VDELP0 = 0x25, VDELP1 = 0x26, VDELBL = 0x27, RESMP0 = 0x28;
const HMOVE = 0x2A, HMCLR = 0x2B, CXCLR = 0x2C;

const BACK = 0x02, ONE = 0x1E, TWO = 0x44, FIELD = 0xC6;
const LINE = 100;

const set = (reg: number, value: number): number[] => [...lda(value), ...sta(reg)];
const COLORS = [...set(COLUBK, BACK), ...set(COLUP0, ONE), ...set(COLUP1, TWO), ...set(COLUPF, FIELD)];
/** Store to `reg` so that the store ends on `cycle` of a fresh line. */
const strobe = (reg: number, cycle: number): number[] => [...sta(WSYNC), ...wait(cycle - 3), ...sta(reg)];

/** A line of a still picture made by `setup`. */
function still(...setup: number[][]): number[] {
  const m = boot(everyLine([...COLORS, ...setup.flat()], []));
  m.runUntil(2);
  return row(m, LINE);
}
/** Runs of `color` along a line, as [first pixel, width]. */
function runs(line: readonly number[], color: number): number[][] {
  const out: number[][] = [];
  line.forEach((c, x) => {
    if (c !== color) return;
    if (line[x - 1] === color) out[out.length - 1][1]++; else out.push([x, 1]);
  });
  return out;
}
const only = (...at: number[]): number[][] => at.map(x => [x, 1]);

/** Player 0 as a single pixel at its left edge, and the others a pixel wide. */
const DOT = set(GRP0, 0x80);
const ON: Record<number, number[]> = {
  [RESP0]: DOT, [RESP1]: set(GRP1, 0x80), [RESM0]: set(ENAM0, 2), [RESM1]: set(ENAM1, 2), [RESBL]: set(ENABL, 2),
};
const COLOR: Record<number, number> = { [RESP0]: ONE, [RESM0]: ONE, [RESP1]: TWO, [RESM1]: TWO, [RESBL]: FIELD };

describe('positioning', () => {
  // Towers' table: CPU cycle, and the pixel of the main copy on later lines.
  const TOWERS = [[23, 6], [24, 9], [25, 12], [30, 27], [48, 81], [49, 84], [60, 117], [74, 159], [75, 2]];

  it.each(TOWERS)('RESP0 ending on cycle %i puts player 0 at pixel %i, and player 1 the same', (cycle, x) => {
    expect(runs(still(DOT, strobe(RESP0, cycle)), ONE)).toEqual(only(x));
    expect(runs(still(ON[RESP1], strobe(RESP1, cycle)), TWO)).toEqual(only(x));
  });

  it.each(TOWERS)('a missile or the ball strobed on cycle %i is a pixel to the left of that', (cycle, x) => {
    for (const reg of [RESM0, RESM1, RESBL]) {
      expect(runs(still(ON[reg], strobe(reg, cycle)), COLOR[reg])).toEqual(only(x - 1));
    }
  });

  // No$2600: 3 for a player and 2 for the rest. (Towers' table has 1 here, by
  // reasoning that leaves out the reset's own two clocks; the schematics give 3.)
  it.each([3, 10, 22])('anywhere in the blanking, cycle %i, is pixel 3, or 2 for a missile or the ball', (cycle) => {
    expect(runs(still(DOT, strobe(RESP0, cycle)), ONE)).toEqual(only(3));
    expect(runs(still(ON[RESM0], strobe(RESM0, cycle)), ONE)).toEqual(only(2));
    expect(runs(still(ON[RESBL], strobe(RESBL, cycle)), FIELD)).toEqual(only(2));
  });

  // Towers: strobed twice a line, the counter never comes round to the main copy.
  it('strobed twice a line, draws the ball at both places and a player or missile at neither', () => {
    const at = (reg: number): number[][] => {
      const m = boot(everyLine([...COLORS, ...ON[reg]], [...wait(24), ...sta(reg), ...wait(17), ...sta(reg)]));
      m.runUntil(2);
      return runs(row(m, LINE), COLOR[reg]);
    };
    // Cycles 30 and 50: beam pixels 22 and 82, and the ball is 4 on.
    expect([at(RESBL), at(RESP0), at(RESM0)]).toEqual([only(26, 86), [], []]);
  });
});

describe('copies and sizes', () => {
  // Towers: copies 16, 32 and 64 pixels on. The strobe on cycle 30 is pixel 27.
  it.each([
    [0, [0]], [1, [0, 16]], [2, [0, 32]], [3, [0, 16, 32]], [4, [0, 64]], [6, [0, 32, 64]],
  ])('NUSIZ %i draws the player and missile at %j', (nusiz, copies) => {
    expect(runs(still(set(NUSIZ0, nusiz), DOT, strobe(RESP0, 30)), ONE)).toEqual(only(...copies.map(c => 27 + c)));
    expect(runs(still(set(NUSIZ0, nusiz), ON[RESM0], strobe(RESM0, 30)), ONE)).toEqual(only(...copies.map(c => 26 + c)));
  });

  it('wraps the copies past the right edge onto the next line', () => {
    expect(runs(still(set(NUSIZ0, 6), DOT, strobe(RESP0, 60)), ONE)).toEqual(only(21, 117, 149));
  });

  // The schematics: the pixel counter's enable lags a clock behind, so a wide
  // player starts a pixel late.
  it.each([[0, 0, 1], [5, 1, 2], [7, 1, 4]])('NUSIZ %i starts %i pixels on, each pixel %i wide', (nusiz, late, wide) => {
    // $A5 is 1010 0101: pixels 0, 2, 5 and 7.
    expect(runs(still(set(NUSIZ0, nusiz), set(GRP0, 0xA5), strobe(RESP0, 30)), ONE))
      .toEqual([0, 2, 5, 7].map(p => [27 + late + p * wide, wide]));
  });

  it.each([[0x00, 1], [0x10, 2], [0x20, 4], [0x30, 8]])('size bits $%i make a missile and the ball %i wide', (bits, wide) => {
    expect(runs(still(set(NUSIZ0, bits), ON[RESM0], strobe(RESM0, 30)), ONE)).toEqual([[26, wide]]);
    expect(runs(still(set(CTRLPF, bits), ON[RESBL], strobe(RESBL, 30)), FIELD)).toEqual([[26, wide]]);
  });

  it('REFP0 D3 draws the player the other way round', () => {
    expect(runs(still(set(REFP0, 8), set(GRP0, 0xB0), strobe(RESP0, 30)), ONE)).toEqual([[31, 2], [34, 1]]);
  });
});

describe('HMOVE', () => {
  /** Where player 0 (from pixel 27) is after one HMOVE ending on `cycle`, and
   *  the line it was done on. */
  function moved(motion: number, cycle: number, after: number[] = []): number[][] {
    return runs(still(DOT, set(HMP0, (motion & 15) << 4), strobe(RESP0, 30), strobe(HMOVE, cycle), after), ONE);
  }

  it.each([-8, -7, -1, 0, 1, 6, 7])('in the blanking moves %i pixels left', (motion) => {
    expect(moved(motion, 3)).toEqual(only(27 - motion));
  });

  it('moves each object by its own register', () => {
    const line = still(DOT, ON[RESM0], strobe(RESP0, 30), strobe(RESM0, 48), set(HMP0, 0x70), set(HMM0, 0x90), strobe(HMOVE, 3));
    expect(runs(line, ONE)).toEqual(only(20, 87));          // 27 - 7, and 80 + 7
  });

  // Towers: the count is not wiped out by a longer blanking, so all go left, 8 more.
  it.each([-8, -7, 0, 7])('ending on cycle 74, with motion %i, moves that and 8 more left', (motion) => {
    expect(moved(motion, 74)).toEqual(only(27 - 8 - motion));
    expect(moved(motion, 73)).toEqual(only(27 - 8 - motion));
  });

  it('HMCLR stops all motion', () => {
    expect(runs(still(DOT, set(HMP0, 0x70), sta(HMCLR), strobe(RESP0, 30), strobe(HMOVE, 3)), ONE)).toEqual(only(27));
  });

  it('done on the visible line moves nothing that has motion 0', () => {
    expect(moved(0, 40)).toEqual(only(27));
  });

  /** How many pixels are black at the left of every line that has an HMOVE
   *  ending on `cycle` of it, or of the line before. */
  function comb(cycle: number): number {
    const m = boot(everyLine(COLORS, [...wait(cycle - 6), ...sta(HMOVE)]));
    m.runUntil(2);
    return row(m, LINE).findIndex(c => c !== 0);
  }

  // The longer blanking is decided at colour clock 64 (the schematics), four
  // clocks or more after the strobe: cycle 20 is the last in time.
  it.each([[6, 8], [20, 8], [21, 0], [40, 0]])('ending on cycle %i blanks %i pixels', (cycle, black) => {
    expect(comb(cycle)).toBe(black);
  });
  it.each([73, 74])('ending on cycle %i leaves the next line whole', (cycle) => {
    // Too late for a WSYNC on the same line, so the loop is two lines long.
    const setup = [...COLORS, ...sta(WSYNC)];
    const start = 0xF000 + setup.length;
    const m = boot([
      ...setup, ...wait(cycle - 6), ...sta(HMOVE), ...sta(WSYNC), 0x4C, start & 0xFF, start >> 8,
    ]);
    m.runUntil(2);
    for (const line of [LINE, LINE + 1]) expect(row(m, line)[0]).toBe(BACK);
  });

  it('hides the playfield under the blank but does not move it', () => {
    const m = boot(everyLine([...COLORS, ...set(PF0, 0xA0)], [...sta(HMOVE)]));   // cells 1 and 3
    m.runUntil(2);
    expect(runs(row(m, LINE), FIELD)).toEqual([[12, 4], [84, 4], [92, 4]]);
  });

  it('never stops when its register is changed as the count ends, as Cosmic Ark does', () => {
    // Towers: $60 written 21 cycles after an HMOVE with $70. From then on the
    // missile gets a clock every 4, 17 of them in each line's 68 of blanking.
    const m = boot(everyLine([
      ...COLORS, ...ON[RESM0], ...set(NUSIZ0, 0x20), ...set(HMM0, 0x70), ...strobe(RESM0, 48),
      ...lda(0x60), ...sta(WSYNC), ...sta(HMOVE), ...wait(18), ...sta(HMM0),
    ], []));
    m.runUntil(2);
    // The missile is 4 wide, so that the early clocks cannot hide it: use its middle.
    const middle = (line: number): number => {
      const lit = row(m, line).flatMap((c, x) => (c === ONE ? [x] : []));
      return lit.length === 0 || lit[lit.length - 1] - lit[0] > 8 ? NaN : (lit[0] + lit[lit.length - 1]) / 2;
    };
    const steps = [0, 1, 2, 3].map(i => middle(LINE + i) - middle(LINE + i + 1)).filter(s => s > 0);
    expect(steps.length).toBeGreaterThan(1);
    for (const step of steps) expect(Math.abs(step - 17)).toBeLessThanOrEqual(1);
  });
});

describe('a missile locked to its player', () => {
  // No$2600: 3 from the left of a normal player, 6 for a double and 10 for a quad.
  it.each([[0, 3], [5, 6], [7, 10]])('with NUSIZ %i is hidden, and let go %i pixels on', (nusiz, middle) => {
    const setup = [set(NUSIZ0, nusiz), ON[RESM0], strobe(RESP0, 30), set(RESMP0, 2)];
    expect(runs(still(...setup), ONE)).toEqual([]);
    const lines2 = [...sta(WSYNC), ...sta(WSYNC), ...sta(WSYNC)];
    expect(runs(still(...setup, lines2, set(RESMP0, 0)), ONE)).toEqual(only(27 + middle));
  });

  it('follows the player, not its copies', () => {
    const wsyncs = [...sta(WSYNC), ...sta(WSYNC), ...sta(WSYNC)];
    const line = still(set(NUSIZ0, 3), ON[RESM0], strobe(RESP0, 30), set(RESMP0, 2), wsyncs, set(RESMP0, 0));
    expect(runs(line, ONE)).toEqual(only(30, 46, 62));
  });
});

describe('vertical delay', () => {
  it('shows GRP0 as it was when GRP1 was last written, and GRP1 as at GRP0', () => {
    const writes = [set(GRP0, 0x80), set(GRP1, 0x40), set(GRP0, 0x01)];
    const at = [strobe(RESP0, 30), strobe(RESP1, 48)];
    const line = still(set(VDELP0, 1), set(VDELP1, 1), ...writes, ...at);
    expect(runs(line, ONE)).toEqual(only(27));              // the $80 GRP1 let through
    expect(runs(line, TWO)).toEqual(only(82));              // the $40 the last GRP0 let through
    expect(runs(still(...writes, ...at), ONE)).toEqual(only(34));
  });

  it('holds ENABL back until GRP1 is written', () => {
    const held = [set(VDELBL, 1), ON[RESBL], strobe(RESBL, 30)];
    expect(runs(still(...held), FIELD)).toEqual([]);
    expect(runs(still(...held, set(GRP1, 0)), FIELD)).toEqual(only(26));
  });
});

/** All six things over the same pixels: the missiles and ball 8 wide from 26
 *  (cycle 30), the players from 27, the playfield everywhere. */
const PILE: Record<string, number[]> = {
  P0: [...set(GRP0, 0xFF), ...strobe(RESP0, 30)], P1: [...set(GRP1, 0xFF), ...strobe(RESP1, 30)],
  M0: [...ON[RESM0], ...strobe(RESM0, 30)], M1: [...ON[RESM1], ...strobe(RESM1, 30)],
  BL: [...ON[RESBL], ...strobe(RESBL, 30)],
  PF: [...set(PF0, 0xFF), ...set(PF1, 0xFF), ...set(PF2, 0xFF)],
};
const WIDE = [...set(NUSIZ0, 0x30), ...set(NUSIZ1, 0x30)];
const pile = (names: string): number[] => names.split(' ').filter(Boolean).flatMap(n => PILE[n]);

describe('priority', () => {
  // No$2600's table, highest first.
  it.each([
    ['normal', 0x30, 'P0 P1 PF', ONE], ['normal', 0x30, 'M0 P1 PF', ONE], ['normal', 0x30, 'P1 BL PF', TWO],
    ['normal', 0x30, 'M1 BL', TWO], ['normal', 0x30, 'BL', FIELD], ['normal', 0x30, '', BACK],
    ['playfield first', 0x34, 'P0 P1 PF', FIELD], ['playfield first', 0x34, 'M0 BL', FIELD],
    ['playfield first', 0x34, 'P0 P1', ONE],
    ['score', 0x32, 'P1 PF', ONE], ['score', 0x32, 'BL', FIELD], ['score', 0x32, 'P1 BL', TWO],
    ['both, which is playfield first', 0x36, 'P0 PF', FIELD],
  ])('%s, CTRLPF $%i: of "%s" shows $%i', (_name, ctrlpf, names, color) => {
    expect(still(WIDE, set(CTRLPF, ctrlpf), pile(names))[30]).toBe(color);
  });

  it('in score colours puts the right half of the playfield level with player 1', () => {
    const line = still(set(CTRLPF, 0x32), WIDE, PILE.PF, set(GRP0, 0xFF), strobe(RESP0, 60));
    expect([line[79], line[80], line[120]]).toEqual([ONE, TWO, ONE]);
  });
});

describe('collisions', () => {
  // The bits of CXM0P to CXPPMM: No$2600's table.
  const PAIRS: [string, number, number][] = [
    ['M0 P1', 0, 0x80], ['M0 P0', 0, 0x40], ['M1 P0', 1, 0x80], ['M1 P1', 1, 0x40],
    ['P0 PF', 2, 0x80], ['P0 BL', 2, 0x40], ['P1 PF', 3, 0x80], ['P1 BL', 3, 0x40],
    ['M0 PF', 4, 0x80], ['M0 BL', 4, 0x40], ['M1 PF', 5, 0x80], ['M1 BL', 5, 0x40],
    ['BL PF', 6, 0x80], ['P0 P1', 7, 0x80], ['M0 M1', 7, 0x40],
  ];
  const latches = (m: Atari2600Machine): number[] => Array.from({ length: 8 }, (_, reg) => m.tia.read(reg));
  function after(...parts: number[][]): number[] {
    const m = boot(everyLine([...WIDE, ...parts.flat()], []));
    m.runUntil(2);
    return latches(m);
  }

  it.each(PAIRS)('%s sets one bit, of register %i', (names, reg, bit) => {
    const want = new Array<number>(8).fill(0);
    want[reg] = bit;
    expect(after(set(CTRLPF, 0x30), set(CXCLR, 0), pile(names))).toEqual(want);
  });

  it('has none while VBLANK is on, and keeps those it had until CXCLR', () => {
    expect(after(set(VBLANK, 2), pile('P0 P1'))[7]).toBe(0);
    expect(after(pile('P0 P1'), sta(WSYNC), sta(WSYNC), set(VBLANK, 2))[7]).toBe(0x80);
    expect(after(pile('P0 P1'), sta(WSYNC), sta(WSYNC), set(VBLANK, 2), sta(CXCLR))[7]).toBe(0);
  });

  it('still has them under the blank an HMOVE leaves', () => {
    // Player 0 at pixel 3, held there by a motion of 0, hidden on every line.
    const m = boot(everyLine([...pile('PF'), ...DOT, ...strobe(RESP0, 10), ...sta(WSYNC)], [...sta(HMOVE)]));
    m.runUntil(2);
    expect(latches(m)[2]).toBe(0x80);
  });

  it('the program reads them up to the clock its read ends on', () => {
    // Both dots at pixel 27, colour clock 95: a read ending on cycle 31 (clock
    // 93) is too early, and one on cycle 32 (96) in time.
    const seen = (cycle: number): number => {
      const m = boot([
        ...DOT, ...ON[RESP1], ...strobe(RESP0, 30), ...strobe(RESP1, 30), ...sta(WSYNC), ...sta(CXCLR),
        ...sta(WSYNC), ...sta(CXCLR), ...wait(cycle - 6), 0xA5, 0x07, 0x85, 0x80, 0x4C, 0x80, 0xF0,
      ]);
      while (m.riot.ram[0] === 0 && m.cpu.tStates < 1000) m.stepInstruction();
      return m.riot.ram[0] & 0xC0;
    };
    expect([seen(31), seen(32)]).toEqual([0, 0x80]);
  });
});
