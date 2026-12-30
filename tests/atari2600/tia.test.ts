/**
 * TIA timing, blanking and playfield, through programs of our own.
 *
 * Expected values are from the sources in docs/plans/atari-2600.md: the
 * playfield's write-to-picture rule and the last cycles it allows (§4.2), the
 * RSYNC figure from Atari's timing sheet, and the Stella Programmer's Guide for
 * the bit order, mirroring, score colours and WSYNC.
 */

import { describe, expect, it } from 'vitest';
import {
  boot, COLUBK, COLUP0, COLUP1, COLUPF, CTRLPF, everyLine, firstPixel, lda, PF0, PF1, PF2, row,
  RSYNC, sta, VBLANK, wait, WSYNC,
} from './program.ts';

const BACK = 0x80, FIELD = 0x1E;
const COLORS = [...lda(BACK), ...sta(COLUBK), ...lda(FIELD), ...sta(COLUPF)];
const LINE = 100;

/** The 40 cells of a line as text, checking that each is one colour. */
function cells(line: readonly number[], on = FIELD): string {
  let out = '';
  for (let x = 0; x < 160; x += 4) {
    expect(new Set(line.slice(x, x + 4)).size, `cell at ${x}`).toBe(1);
    out += line[x] === on ? '#' : '.';
  }
  return out;
}

/** Shows one still playfield. */
function still(pf0: number, pf1: number, pf2: number, ctrlpf: number, setup: number[] = []): number[] {
  const m = boot(everyLine([
    ...COLORS, ...setup, ...lda(ctrlpf), ...sta(CTRLPF),
    ...lda(pf0), ...sta(PF0), ...lda(pf1), ...sta(PF1), ...lda(pf2), ...sta(PF2),
  ], []));
  m.runUntil(2);
  return row(m, LINE);
}

describe('playfield', () => {
  it('shows PF0 low bit first from D4, PF1 high bit first and PF2 low bit first', () => {
    // D4 of PF0, D7 and D6 of PF1, D0 and D7 of PF2; PF0's low half is not connected.
    const half = '#...##......#......#';
    expect(cells(still(0x1F, 0xC0, 0x81, 0))).toBe(half + half);
  });

  it('mirrors the right half with CTRLPF D0', () => {
    expect(cells(still(0x1F, 0xC0, 0x81, 1))).toBe('#...##......#......#' + '#......#......##...#');
  });

  it('takes the player colours, one a half, with CTRLPF D1', () => {
    const line = still(0x10, 0, 0, 2, [...lda(0x44), ...sta(COLUP0), ...lda(0xC6), ...sta(COLUP1)]);
    expect([line[0], line[79], line[80], line[159]]).toEqual([0x44, BACK, 0xC6, BACK]);
  });
});

/** The register's full value, stored to end on `cycle` of a line that began
 *  with it clear. */
function storedOn(reg: number, cycle: number, ctrlpf: number): number[] {
  // The body starts on cycle 3: LDA, STA and LDA end on 5, 8 and 10.
  const m = boot(everyLine(
    [...COLORS, ...lda(ctrlpf), ...sta(CTRLPF)],
    [...lda(0), ...sta(reg), ...lda(0xFF), ...wait(cycle - 13), ...sta(reg)],
  ));
  m.runUntil(2);
  return row(m, LINE);
}

describe('a playfield write in the middle of a line', () => {
  // The first pixel each register draws, and the last cycle a store may end on.
  it.each([
    ['PF0, left', PF0, 0, 0, 22],
    ['PF1, left', PF1, 0, 16, 27],
    ['PF2, left', PF2, 0, 48, 38],
    ['PF0, right repeated', PF0, 0, 80, 48],
    ['PF1, right repeated', PF1, 0, 96, 54],
    ['PF2, right repeated', PF2, 0, 128, 64],
    ['PF0, right mirrored', PF0, 1, 144, 70],
    ['PF1, right mirrored', PF1, 1, 112, 59],
    ['PF2, right mirrored', PF2, 1, 80, 48],
  ])('%s: whole when stored in time, a cell short when a cycle late', (_name, reg, ctrlpf, x, last) => {
    expect(storedOn(reg, last, ctrlpf).indexOf(FIELD)).toBe(x);
    expect(storedOn(reg, last + 1, ctrlpf).indexOf(FIELD)).toBe(x + 4);
  });
});

describe('other writes in the middle of a line', () => {
  it('shows VBLANK one clock after it lands', () => {
    const m = boot(everyLine([...COLORS], [...lda(0), ...sta(VBLANK), ...lda(2), ...wait(17), ...sta(VBLANK)]));
    m.runUntil(2);
    // The store ends on cycle 30, colour clock 90, which is pixel 22.
    const line = row(m, LINE);
    expect(line.slice(20, 25)).toEqual([BACK, BACK, BACK, 0, 0]);
    expect(line.lastIndexOf(BACK)).toBe(22);
  });

  it('shows a colour from the pixel it lands on (assumed; no source gives it)', () => {
    const m = boot(everyLine([], [...lda(0x10), ...sta(COLUBK), ...lda(BACK), ...wait(17), ...sta(COLUBK)]));
    m.runUntil(2);
    expect(row(m, LINE).slice(20, 24)).toEqual([0x10, 0x10, BACK, BACK]);
  });
});

describe('WSYNC', () => {
  /** The cycle the CPU goes on at after a WSYNC store ending on `cycle`. */
  function goesOnAt(cycle: number): number {
    const m = boot([...wait(cycle - 3), ...sta(WSYNC)]);
    while (m.memory.peekByte(m.cpu.pc) !== 0x85) m.stepInstruction();
    m.stepInstruction();
    return m.cpu.tStates;
  }

  it('holds the CPU to the end of the line', () => {
    expect(goesOnAt(3)).toBe(76);
    expect(goesOnAt(75)).toBe(76);
  });

  it('holds it for nothing when the store ends with the line, and for a whole line a cycle later', () => {
    expect(goesOnAt(76)).toBe(76);
    expect(goesOnAt(77)).toBe(152);
  });
});

describe('RSYNC', () => {
  it('starts a new line 9 colour clocks after it lands', () => {
    // The store ends on cycle 20, so the line starts on 23, and 76 later the next.
    const m = boot([...wait(17), ...sta(RSYNC), ...sta(WSYNC), ...sta(WSYNC)]);
    while (m.cpu.tStates < 20) m.stepInstruction();
    m.stepInstruction();
    expect(m.cpu.tStates).toBe(23);
    m.stepInstruction();
    expect(m.cpu.tStates).toBe(23 + 76);
  });
});

describe('the picture', () => {
  it('has 68 blanked clocks before the first pixel', () => {
    // A store ending on cycle 23 lands on clock 69, pixel 1.
    const m = boot(everyLine([], [...lda(0), ...sta(COLUBK), ...lda(BACK), ...wait(10), ...sta(COLUBK)]));
    m.runUntil(2);
    expect(firstPixel(m, LINE, BACK)).toBe(1);
  });
});
