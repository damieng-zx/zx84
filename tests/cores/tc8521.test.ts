/**
 * TC8521 real-time clock tests: BCD register encoding, rollovers (including
 * the leap-year counter), 12/24-hour display, the timer-enable gate, page
 * selection and the reset register.
 */

import { describe, it, expect } from 'vitest';
import { Tc8521 } from '@/cores/tc8521.ts';

const TIMER_EN = 0x08;
const PAGE_ALARM = 1;

function clock(t: Parameters<Tc8521['setTime']>[0]): Tc8521 {
  const c = new Tc8521();
  c.setTime(t);
  c.write(0x0D, TIMER_EN);
  return c;
}

const T = (year: number, month: number, day: number, hour: number, min: number, sec: number, weekday = 0) =>
  ({ year, month, day, weekday, hour, min, sec });

describe('TC8521 registers', () => {
  it('encodes the clock as BCD digit pairs across registers 0–C', () => {
    const c = clock(T(2024, 12, 31, 23, 58, 47, 2));
    expect(c.read(0)).toBe(7);      // seconds units
    expect(c.read(1)).toBe(4);      // seconds tens
    expect(c.read(2)).toBe(8);
    expect(c.read(3)).toBe(5);
    expect(c.read(4)).toBe(3);      // 24-hour: 23
    expect(c.read(5)).toBe(2);
    expect(c.read(6)).toBe(2);      // weekday
    expect(c.read(7)).toBe(1);
    expect(c.read(8)).toBe(3);
    expect(c.read(9)).toBe(2);      // month 12
    expect(c.read(10)).toBe(1);
    expect(c.read(11)).toBe(4);     // year 24
    expect(c.read(12)).toBe(2);
  });

  it('returns 0 from the write-only test and reset registers', () => {
    const c = clock(T(2000, 1, 1, 0, 0, 0));
    c.write(0x0E, 0xF);
    c.write(0x0F, 0x8);
    expect(c.read(0x0E)).toBe(0);
    expect(c.read(0x0F)).toBe(0);
  });

  it('reads the mode register back, including the page and enable bits', () => {
    const c = new Tc8521();
    c.write(0x0D, 0x0D);
    expect(c.read(0x0D)).toBe(0x0D);
  });

  it('accepts a time written digit by digit', () => {
    const c = new Tc8521();
    c.write(1, 5); c.write(0, 9);             // 59 s
    c.write(3, 4); c.write(2, 2);             // 42 min
    c.write(5, 1); c.write(4, 7);             // 17 h
    c.write(8, 2); c.write(7, 8);             // day 28
    c.write(10, 0); c.write(9, 2);            // February
    c.write(12, 2); c.write(11, 5);           // 25
    expect(c.getTime()).toMatchObject({ sec: 59, min: 42, hour: 17, day: 28, month: 2, year: 25 });
  });
});

describe('TC8521 counting', () => {
  it('does not count while the timer-enable bit is clear', () => {
    const c = new Tc8521();
    c.setTime(T(2024, 1, 1, 0, 0, 0));
    c.advance(10);
    expect(c.getTime().sec).toBe(0);
    c.write(0x0D, TIMER_EN);
    c.advance(10);
    expect(c.getTime().sec).toBe(10);
  });

  it('carries fractions of a second between advances', () => {
    const c = clock(T(2024, 1, 1, 0, 0, 0));
    c.advance(0.6);
    expect(c.getTime().sec).toBe(0);
    c.advance(0.6);
    expect(c.getTime().sec).toBe(1);
  });

  it('rolls 23:59:59 into the next day and advances the weekday, wrapping 6 → 0', () => {
    const c = clock(T(2023, 3, 4, 23, 59, 59, 6));
    c.advance(1);
    expect(c.getTime()).toMatchObject({ day: 5, hour: 0, min: 0, sec: 0, weekday: 0 });
  });

  it('gives February 29 days only while the leap counter is 0', () => {
    const leap = clock(T(2024, 2, 28, 23, 59, 59));   // 2024 % 4 = 0 → counter 0
    leap.advance(1);
    expect(leap.getTime()).toMatchObject({ month: 2, day: 29 });
    const plain = clock(T(2023, 2, 28, 23, 59, 59));  // counter 3
    plain.advance(1);
    expect(plain.getTime()).toMatchObject({ month: 3, day: 1 });
  });

  it('rolls 31 December into January, bumping the two-digit year and the leap counter', () => {
    const c = clock(T(2023, 12, 31, 23, 59, 59));
    expect(c.getTime().leap).toBe(3);
    c.advance(1);
    expect(c.getTime()).toMatchObject({ year: 24, month: 1, day: 1, leap: 0 });
  });

  it('wraps year 99 to 00', () => {
    const c = clock(T(2099, 12, 31, 23, 59, 59));
    c.advance(1);
    expect(c.getTime().year).toBe(0);
  });

  it('uses 30-day months for April, June, September and November', () => {
    for (const m of [4, 6, 9, 11]) {
      const c = clock(T(2023, m, 30, 23, 59, 59));
      c.advance(1);
      expect(c.getTime()).toMatchObject({ month: m + 1, day: 1 });
    }
  });
});

describe('TC8521 12/24-hour mode', () => {
  function twelveHour(hour: number): Tc8521 {
    const c = clock(T(2024, 1, 1, hour, 0, 0));
    c.write(0x0D, TIMER_EN | PAGE_ALARM);
    c.write(10, 0);                          // 12-hour
    c.write(0x0D, TIMER_EN);
    return c;
  }

  it.each([
    [0, 2, 1],      // 00:00 → 12 AM: units 2, tens 1, PM 0
    [1, 1, 0],
    [11, 1, 1],
    [12, 2, 3],     // 12:00 → 12 PM: tens 1 | PM(2) = 3
    [13, 1, 2],     // 1 PM
    [23, 1, 3],     // 11 PM
  ])('displays 24-hour %i as units %i, tens/PM %i', (h, units, tens) => {
    const c = twelveHour(h);
    expect(c.read(4)).toBe(units);
    expect(c.read(5)).toBe(tens);
  });

  it('keeps counting in 24-hour terms underneath', () => {
    const c = twelveHour(11);
    c.advance(3600);
    expect(c.getTime().hour).toBe(12);
  });

  it('reads the 12/24 select back on the alarm page', () => {
    const c = new Tc8521();
    c.write(0x0D, PAGE_ALARM);
    expect(c.read(10)).toBe(1);              // 24-hour after power-on
    c.write(10, 0);
    expect(c.read(10)).toBe(0);
  });
});

describe('TC8521 pages and reset', () => {
  it('reads and writes the leap counter on page 1, register B', () => {
    const c = new Tc8521();
    c.write(0x0D, PAGE_ALARM);
    c.write(11, 2);
    expect(c.read(11)).toBe(2);
    expect(c.getTime().leap).toBe(2);
  });

  it('keeps the alarm registers separate from the clock', () => {
    const c = clock(T(2024, 1, 1, 10, 20, 30));
    c.write(0x0D, TIMER_EN | PAGE_ALARM);
    c.write(2, 5); c.write(3, 3);            // alarm 35 min
    expect(c.read(2)).toBe(5);
    expect(c.read(3)).toBe(3);
    expect(c.getTime().min).toBe(20);
    c.write(0x0D, TIMER_EN);
    expect(c.read(2)).toBe(0);               // clock minutes units
  });

  it('clears the alarm registers with reset bit 0 and leaves the clock alone', () => {
    const c = clock(T(2024, 1, 1, 10, 20, 30));
    c.write(0x0D, TIMER_EN | PAGE_ALARM);
    c.write(2, 5); c.write(7, 9);
    c.write(0x0F, 0x01);
    expect(c.read(2)).toBe(0);
    expect(c.read(7)).toBe(0);
    expect(c.getTime().min).toBe(20);
  });

  it('discards the sub-second remainder with reset bit 1', () => {
    const c = clock(T(2024, 1, 1, 0, 0, 0));
    c.advance(0.9);
    c.write(0x0F, 0x02);
    c.advance(0.2);
    expect(c.getTime().sec).toBe(0);
  });

  it('holds 13 nibbles of RAM on each of pages 2 and 3, independently', () => {
    const c = new Tc8521();
    c.write(0x0D, 2); c.write(0, 0xA); c.write(12, 0x5);
    c.write(0x0D, 3); c.write(0, 0x3);
    c.write(0x0D, 2);
    expect(c.read(0)).toBe(0xA);
    expect(c.read(12)).toBe(0x5);
    c.write(0x0D, 3);
    expect(c.read(0)).toBe(0x3);
    expect(c.read(12)).toBe(0);
  });

  it('masks every register to four bits', () => {
    const c = new Tc8521();
    c.write(0x0D, 2);
    c.write(1, 0xFB);
    expect(c.read(1)).toBe(0xB);
  });
});

describe('TC8521 alarm', () => {
  const ALARM_EN = 0x04;
  /** Set alarm registers by number on page 1, after clearing them. */
  function withAlarm(t: Parameters<Tc8521['setTime']>[0], regs: Record<number, number>, enable = ALARM_EN): Tc8521 {
    const c = clock(t);
    c.write(0x0D, TIMER_EN | PAGE_ALARM);
    c.write(0x0F, 0x0D);                       // clear the alarm registers
    for (const [reg, value] of Object.entries(regs)) c.write(Number(reg), value);
    c.write(0x0D, TIMER_EN | enable);
    return c;
  }
  const AT_0815 = { 5: 0, 4: 8, 3: 1, 2: 5 };

  it('goes off as the minute comes round, once', () => {
    const c = withAlarm(T(2024, 5, 6, 8, 14, 0), AT_0815);
    c.advance(59);
    expect(c.takeAlarm()).toBe(false);
    c.advance(1);
    expect(c.takeAlarm()).toBe(true);
    expect(c.takeAlarm()).toBe(false);
    c.advance(59);
    expect(c.takeAlarm()).toBe(false);
  });

  it('needs the hour to match as well as the minute', () => {
    const c = withAlarm(T(2024, 5, 6, 9, 14, 0), AT_0815);
    c.advance(120);
    expect(c.takeAlarm()).toBe(false);
  });

  it('is caught part-way through a long jump of the clock', () => {
    const c = withAlarm(T(2024, 5, 6, 7, 0, 0), AT_0815);
    c.advance(3 * 3600);
    expect(c.takeAlarm()).toBe(true);
  });

  it('waits for the day, when one is set', () => {
    const c = withAlarm(T(2024, 5, 6, 8, 0, 0), { ...AT_0815, 8: 0, 7: 7 });
    c.advance(3600);
    expect(c.takeAlarm()).toBe(false);
    c.advance(86400);
    expect(c.takeAlarm()).toBe(true);
  });

  it('takes the weekday into account only when it has been written', () => {
    const wrongDay = withAlarm(T(2024, 5, 6, 8, 14, 0, 1), { ...AT_0815, 6: 3 });
    wrongDay.advance(60);
    expect(wrongDay.takeAlarm()).toBe(false);
    const anyDay = withAlarm(T(2024, 5, 6, 8, 14, 0, 1), AT_0815);
    anyDay.advance(60);
    expect(anyDay.takeAlarm()).toBe(true);
  });

  it('stays quiet while it is disabled, or when nothing has been set', () => {
    const disabled = withAlarm(T(2024, 5, 6, 8, 14, 0), AT_0815, 0);
    disabled.advance(60);
    expect(disabled.takeAlarm()).toBe(false);
    const unset = withAlarm(T(2024, 5, 6, 23, 59, 0), {});
    unset.advance(120);
    expect(unset.takeAlarm()).toBe(false);
  });

  it('puts the hour together from its two digits', () => {
    const c = withAlarm(T(2024, 5, 6, 20, 14, 0), { 4: 0, 5: 2, 3: 1, 2: 5 });
    c.advance(60);
    expect(c.takeAlarm()).toBe(true);
    const back = withAlarm(T(2024, 5, 6, 19, 14, 0), { 4: 9, 5: 1, 3: 1, 2: 5 });
    back.advance(60);
    expect(back.takeAlarm()).toBe(true);
  });
});
