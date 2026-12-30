/** MM58167A clock, against National's data sheet. */
import { describe, expect, it } from 'vitest';
import { Mm58167 } from '@/cores/mm58167.ts';

const at = (month: number, day: number, hour: number, min: number, sec: number, ms = 0): Mm58167 => {
  const c = new Mm58167();
  c.setTime({ month, day, weekday: 6, hour, min, sec, ms });
  return c;
};
const regs = (c: Mm58167): number[] => [7, 6, 5, 4, 3, 2, 1, 0].map(r => c.read(r));

describe('MM58167 counters', () => {
  it('reads BCD, with the thousandths in the high digit', () => {
    expect(regs(at(12, 30, 23, 59, 48, 376))).toEqual([0x12, 0x30, 7, 0x23, 0x59, 0x48, 0x37, 0x60]);
  });

  it('carries from the last millisecond of a year to the first of the next', () => {
    const c = at(12, 31, 23, 59, 59, 999);
    c.advance(0.001);
    expect(regs(c)).toEqual([0x01, 0x01, 1, 0, 0, 0, 0, 0]);
  });

  it('gives February 28 days, having no year to tell a leap year by', () => {
    const c = at(2, 28, 23, 59, 59, 999);
    c.advance(0.001);
    expect([c.read(7), c.read(6)]).toEqual([3, 1]);
  });

  it('GO rounds to the nearest minute', () => {
    const up = at(1, 1, 9, 59, 40, 500);
    up.write(0x15, 0);
    expect([up.read(4), up.read(3), up.read(2), up.read(1)]).toEqual([0x10, 0, 0, 0]);
    const down = at(1, 1, 9, 59, 39, 999);
    down.write(0x15, 0);
    expect([down.read(4), down.read(3), down.read(2), down.read(1)]).toEqual([9, 0x59, 0, 0]);
  });
});

describe('MM58167 interrupts', () => {
  it('raises only what the control register enables, and a read clears it', () => {
    const c = at(1, 1, 0, 0, 59, 999);
    c.advance(0.001);
    expect(c.irq).toBe(false);
    c.setTime({ month: 1, day: 1, weekday: 0, hour: 0, min: 0, sec: 59, ms: 999 });
    c.write(0x11, 0x08);
    c.advance(0.001);
    expect(c.irq).toBe(true);
    expect(c.peek(0x10)).toBe(0x08);
    expect(c.read(0x10)).toBe(0x08);
    expect(c.read(0x10)).toBe(0);
    expect(c.irq).toBe(false);
  });

  it('matches the latches digit by digit, C-F matching anything', () => {
    const c = at(5, 5, 5, 5, 11, 0);
    for (let r = 8; r < 16; r++) c.write(r, 0xFF);
    c.write(0x08, 0x00);
    c.write(0x09, 0x00);
    c.write(0x0A, 0xF3);          // any second that ends in 3
    c.write(0x11, 0x01);
    c.advance(1.999);
    expect(c.irq).toBe(false);
    c.advance(0.001);
    expect(c.irq).toBe(true);
  });
});
