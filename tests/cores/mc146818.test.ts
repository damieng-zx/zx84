/**
 * MC146818 real-time clock, against the Motorola data sheet: the register map,
 * the two number formats and two hour formats, the calendar, and the three
 * interrupt sources.
 */

import { describe, expect, it } from 'vitest';
import { Mc146818 } from '@/cores/mc146818.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

const A = 0x0a, B = 0x0b, C = 0x0c, D = 0x0d;
const SET = 0x80, PIE = 0x40, AIE = 0x20, UIE = 0x10, BINARY = 0x04, H24 = 0x02, DSE = 0x01;

function write(c: Mc146818, reg: number, value: number): void { c.select(reg); c.writeData(value); }
function read(c: Mc146818, reg: number): number { c.select(reg); return c.readData(); }

/** Registers 0, 2, 4 and 6-9: seconds, minutes, hours, weekday, day, month, year. */
const time = (c: Mc146818) => [0, 2, 4, 6, 7, 8, 9].map(reg => read(c, reg));

function build(b: number, ...values: number[]): Mc146818 {
  const c = new Mc146818();
  write(c, B, b);
  [0, 2, 4, 6, 7, 8, 9].forEach((reg, i) => write(c, reg, values[i]));
  return c;
}

describe('MC146818 calendar', () => {
  it('carries from the last second of a century, in binary', () => {
    // Friday 31 December 1999.
    const c = build(BINARY | H24, 59, 59, 23, 6, 31, 12, 99);
    c.advance(1);
    expect(time(c)).toEqual([0, 0, 0, 7, 1, 1, 0]);
  });

  it('carries in BCD', () => {
    const c = build(H24, 0x59, 0x59, 0x09, 7, 0x09, 0x09, 0x89);
    c.advance(1);
    expect(time(c)).toEqual([0, 0, 0x10, 7, 0x09, 0x09, 0x89]);
  });

  it.each([
    [0x11, 0x92],                                      // 11 am → 12 pm
    [0x91, 0x12],                                      // 11 pm → 12 am
    [0x12, 0x01],                                      // 12 am → 1 am
    [0x92, 0x81],                                      // 12 pm → 1 pm
  ])('takes hour %i to %i by the 12-hour clock in BCD', (from, to) => {
    const c = build(0, 0x59, 0x59, from, 1, 1, 1, 1);
    c.advance(1);
    expect(read(c, 4)).toBe(to);
  });

  it.each([[92, 29], [93, 1], [0, 29]])('ends February %i on the right day', (year, day) => {
    const c = build(BINARY | H24, 59, 59, 23, 1, 28, 2, year);
    c.advance(1);
    expect(read(c, 7)).toBe(day);
  });

  it('gets through a year at once', () => {
    // 1 January 1993, a Friday; 365 days and a second later is a Saturday.
    const c = build(BINARY | H24, 0, 0, 12, 6, 1, 1, 93);
    c.advance(365 * 86400 + 1);
    expect(time(c)).toEqual([1, 0, 12, 7, 1, 1, 94]);
  });

  it('puts the clock forward on the last Sunday in April, and back once in October', () => {
    const april = build(BINARY | H24 | DSE, 59, 59, 1, 1, 26, 4, 92);
    april.advance(1);
    expect(read(april, 4)).toBe(3);
    const october = build(BINARY | H24 | DSE, 59, 59, 1, 1, 25, 10, 92);
    october.advance(1);
    expect(read(october, 4)).toBe(1);
    october.advance(3600);
    expect(read(october, 4)).toBe(2);
  });

  it('stands still while SET is on or the divider is held', () => {
    const c = build(BINARY | H24 | SET, 5, 0, 0, 1, 1, 1, 1);
    c.advance(10);
    expect(read(c, 0)).toBe(5);
    write(c, B, BINARY | H24);
    write(c, A, 0x70);
    c.advance(10);
    expect(read(c, 0)).toBe(5);
    // Let go, the first update is half a second away.
    write(c, A, 0x20);
    c.advance(0.4);
    expect(read(c, 0)).toBe(5);
    c.advance(0.1);
    expect(read(c, 0)).toBe(6);
  });
});

describe('MC146818 registers', () => {
  it('keeps its RAM, and decodes six address bits', () => {
    const c = new Mc146818();
    write(c, 0x3f, 0xa5);
    expect(read(c, 0x7f)).toBe(0xa5);
  });

  it('reads valid RAM and time in D, and never an update in progress in A', () => {
    const c = new Mc146818();
    write(c, D, 0);
    write(c, A, 0xa6);
    expect(read(c, D)).toBe(0x80);
    expect(read(c, A)).toBe(0x26);
  });
});

describe('MC146818 interrupts', () => {
  it('flags an alarm whether or not it is enabled, but interrupts only when it is', () => {
    const c = build(BINARY | H24, 29, 30, 7, 1, 1, 1, 1);
    write(c, 1, 30); write(c, 3, 30); write(c, 5, 7);
    c.advance(1);
    expect(c.irqLine).toBe(false);
    expect(c.takeAlarm()).toBe(false);
    write(c, B, BINARY | H24 | AIE);
    expect(c.irqLine).toBe(true);
    expect(read(c, C)).toBe(0xb0);                     // IRQF, AF and UF
    expect(read(c, C)).toBe(0);
    expect(c.irqLine).toBe(false);
  });

  it('matches any hour with an alarm byte of C0h or more', () => {
    const c = build(BINARY | H24 | AIE, 59, 59, 3, 1, 1, 1, 1);
    write(c, 1, 0); write(c, 3, 0); write(c, 5, 0xc0);
    c.advance(1);
    expect(c.takeAlarm()).toBe(true);
    expect(c.takeAlarm()).toBe(false);
    c.advance(3600);
    expect(c.takeAlarm()).toBe(true);
  });

  it('meets an alarm that falls in a long absence', () => {
    const c = build(BINARY | H24 | AIE, 0, 0, 12, 1, 1, 1, 1);
    write(c, 1, 0); write(c, 3, 30); write(c, 5, 6);
    c.advance(5 * 86400);
    expect(c.takeAlarm()).toBe(true);
  });

  it('raises the periodic interrupt at the rate in A', () => {
    const c = new Mc146818();
    write(c, A, 0x26);                                 // rate 6: 976.5625 µs
    write(c, B, PIE);
    c.advance(976e-6);
    expect(c.irqLine).toBe(false);
    c.advance(1e-6);
    expect(read(c, C)).toBe(0xc0);
  });

  it('turns the update interrupt off when SET is written', () => {
    const c = new Mc146818();
    write(c, B, SET | UIE | AIE);
    expect(read(c, B)).toBe(SET | AIE);
  });

  it('loses its enables to the reset pin, and nothing else', () => {
    const c = build(BINARY | H24 | PIE | AIE | UIE, 1, 2, 3, 4, 5, 6, 7);
    c.advance(1);
    c.resetPin();
    expect(read(c, B)).toBe(BINARY | H24);
    expect(read(c, C)).toBe(0);
    expect(time(c)).toEqual([2, 2, 3, 4, 5, 6, 7]);
  });
});

it('MC146818 state carries the fraction of a second', () => {
  const a = build(BINARY | H24, 10, 0, 0, 1, 1, 1, 1);
  a.advance(0.75);
  const w = new StateWriter();
  a.saveState(w);
  const b = new Mc146818();
  b.loadState(new StateReader(w.finish()));
  b.advance(0.25);
  expect(read(b, 0)).toBe(11);
});
