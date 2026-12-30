/**
 * National MM58167A real-time clock.
 *
 * Counters from thousandths of a second to months, in BCD, a set of eight
 * latches of the same shape that can be compared with them, and an interrupt
 * output. There is no year counter, so software keeps the year somewhere else.
 *
 *   00  thousandths (high digit)     08-0F  the latches, one for each counter
 *   01  tenths, hundredths           10     interrupt status (a read clears it)
 *   02  seconds                      11     interrupt control
 *   03  minutes                      12     counter reset, a bit for each
 *   04  hours (0-23)                 13     latch reset, a bit for each
 *   05  day of the week (1-7)        14     status: a counter rolled over
 *   06  day of the month                    while it was being read
 *   07  month                        15     GO: zero the seconds and below
 *
 * Interrupt status and control: bit 0 the latches match, 1 every tenth of a
 * second, 2 second, 3 minute, 4 hour, 5 day, 6 week, 7 month. A latch digit
 * with its top two bits set matches anything.
 *
 * A read here happens at one instant, so the rollover status is always clear.
 * The standby interrupt ($16) is a second output pin and the test mode ($1F)
 * is the factory's; neither does anything.
 *
 * Reference: National Semiconductor MM58167A data sheet.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

const LATCHES = 0x08;
const IRQ_STATUS = 0x10, IRQ_CONTROL = 0x11, COUNTER_RESET = 0x12, LATCH_RESET = 0x13;
const GO = 0x15;

const IRQ_COMPARE = 0x01, IRQ_TENTH = 0x02, IRQ_SECOND = 0x04, IRQ_MINUTE = 0x08;
const IRQ_HOUR = 0x10, IRQ_DAY = 0x20, IRQ_WEEK = 0x40, IRQ_MONTH = 0x80;

/** February always has 28 days: the chip does not know the year. */
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const bcd = (n: number): number => (Math.floor(n / 10) << 4) | n % 10;
const fromBcd = (v: number): number => (v >> 4) * 10 + (v & 0x0F);

export interface Mm58167Time {
  readonly month: number; readonly day: number;
  /** 0 = Sunday. */
  readonly weekday: number;
  readonly hour: number; readonly min: number; readonly sec: number; readonly ms?: number;
}

export class Mm58167 {
  private ms = 0;
  private sec = 0;
  private min = 0;
  private hour = 0;
  private weekday = 1;
  private day = 1;
  private month = 1;
  /** The eight latches. */
  readonly latches = new Uint8Array(8);
  private status = 0;
  private control = 0;
  /** Milliseconds not yet counted. */
  private frac = 0;

  /** The interrupt output, as asserted or not. */
  get irq(): boolean { return this.status !== 0; }

  setTime(t: Mm58167Time): void {
    this.ms = t.ms ?? 0;
    this.sec = t.sec; this.min = t.min; this.hour = t.hour;
    this.weekday = t.weekday % 7 + 1; this.day = t.day; this.month = t.month;
    this.frac = 0;
  }

  getTime(): Required<Mm58167Time> {
    const { ms, sec, min, hour, day, month } = this;
    return { ms, sec, min, hour, day, month, weekday: this.weekday - 1 };
  }

  private counter(n: number): number {
    switch (n) {
      case 0: return (this.ms % 10) << 4;
      case 1: return bcd(Math.floor(this.ms / 10));
      case 2: return bcd(this.sec);
      case 3: return bcd(this.min);
      case 4: return bcd(this.hour);
      case 5: return this.weekday;
      case 6: return bcd(this.day);
      default: return bcd(this.month);
    }
  }

  private setCounter(n: number, v: number): void {
    switch (n) {
      case 0: this.ms = Math.floor(this.ms / 10) * 10 + (v >> 4) % 10; break;
      case 1: this.ms = this.ms % 10 + (fromBcd(v) % 100) * 10; break;
      case 2: this.sec = fromBcd(v & 0x7F) % 60; break;
      case 3: this.min = fromBcd(v & 0x7F) % 60; break;
      case 4: this.hour = fromBcd(v & 0x3F) % 24; break;
      case 5: this.weekday = Math.min(7, Math.max(1, v & 7)); break;
      case 6: this.day = Math.min(31, Math.max(1, fromBcd(v & 0x3F))); break;
      default: this.month = Math.min(12, Math.max(1, fromBcd(v & 0x1F)));
    }
  }

  read(reg: number): number {
    const value = this.peek(reg);
    if ((reg & 0x1F) === IRQ_STATUS) this.status = 0;
    return value;
  }

  /** The register without the side effect of reading it. */
  peek(reg: number): number {
    reg &= 0x1F;
    if (reg < LATCHES) return this.counter(reg);
    if (reg < IRQ_STATUS) return this.latches[reg - LATCHES];
    if (reg === IRQ_STATUS) return this.status;
    return 0;
  }

  write(reg: number, value: number): void {
    reg &= 0x1F;
    value &= 0xFF;
    if (reg < LATCHES) { this.setCounter(reg, value); return; }
    if (reg < IRQ_STATUS) { this.latches[reg - LATCHES] = value; return; }
    switch (reg) {
      case IRQ_CONTROL: this.control = value; return;
      case COUNTER_RESET:
        for (let n = 0; n < 8; n++) if (value & (1 << n)) this.setCounter(n, 0);
        return;
      case LATCH_RESET:
        for (let n = 0; n < 8; n++) if (value & (1 << n)) this.latches[n] = 0;
        return;
      case GO:
        // Rounds to the nearest minute.
        if (this.sec >= 40) this.nextMinute();
        this.sec = this.ms = this.frac = 0;
        return;
      default:
    }
  }

  private raise(bit: number): void { this.status |= bit & this.control; }

  /** Let `seconds` of time pass. */
  advance(seconds: number): void {
    this.frac += seconds * 1000;
    while (this.frac >= 1) {
      this.frac -= 1;
      this.nextMs();
      if ((this.control & IRQ_COMPARE) !== 0 && this.matches()) this.raise(IRQ_COMPARE);
    }
  }

  private matches(): boolean {
    for (let n = 0; n < 8; n++) {
      const latch = this.latches[n];
      const now = this.counter(n);
      if ((latch & 0xC0) !== 0xC0 && (latch & 0xF0) !== (now & 0xF0)) return false;
      if ((latch & 0x0C) !== 0x0C && (latch & 0x0F) !== (now & 0x0F)) return false;
    }
    return true;
  }

  private nextMs(): void {
    this.ms++;
    if (this.ms % 100 === 0) this.raise(IRQ_TENTH);
    if (this.ms < 1000) return;
    this.ms = 0;
    this.raise(IRQ_SECOND);
    if (++this.sec < 60) return;
    this.sec = 0;
    this.nextMinute();
  }

  private nextMinute(): void {
    this.raise(IRQ_MINUTE);
    if (++this.min < 60) return;
    this.min = 0;
    this.raise(IRQ_HOUR);
    if (++this.hour < 24) return;
    this.hour = 0;
    this.raise(IRQ_DAY);
    if (++this.weekday > 7) { this.weekday = 1; this.raise(IRQ_WEEK); }
    if (++this.day <= MONTH_DAYS[this.month - 1]) return;
    this.day = 1;
    this.raise(IRQ_MONTH);
    if (++this.month > 12) this.month = 1;
  }

  saveState(w: StateSink): void {
    w.u16(this.ms); w.u8(this.sec); w.u8(this.min); w.u8(this.hour);
    w.u8(this.weekday); w.u8(this.day); w.u8(this.month);
    w.raw(this.latches); w.u8(this.status); w.u8(this.control); w.f64(this.frac);
  }

  loadState(r: StateSource): void {
    this.ms = r.u16(); this.sec = r.u8(); this.min = r.u8(); this.hour = r.u8();
    this.weekday = r.u8(); this.day = r.u8(); this.month = r.u8();
    r.rawInto(this.latches); this.status = r.u8(); this.control = r.u8(); this.frac = r.f64();
  }
}
