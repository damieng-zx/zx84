/**
 * Motorola MC146818 real-time clock plus RAM.
 *
 * Sixty-four bytes behind an address latch and a data register:
 *
 *   00 seconds       01 seconds alarm    02 minutes     03 minutes alarm
 *   04 hours         05 hours alarm      06 weekday (1 = Sunday)
 *   07 day           08 month            09 year (two digits)
 *   0A  bit 7 update in progress · bits 6-4 divider · bits 3-0 periodic rate
 *   0B  bit 7 SET (holds updates off) · 6 periodic, 5 alarm, 4 update-ended
 *       interrupt enable · 3 square wave · 2 binary (0 = BCD) · 1 24-hour ·
 *       0 daylight saving
 *   0C  read-only: bit 7 any enabled interrupt · 6 periodic · 5 alarm · 4 update
 *       ended. Reading it clears all four.
 *   0D  read-only: bit 7 valid RAM and time
 *   0E-3F  fifty bytes of RAM
 *
 * The time bytes are held as they were written. Changing the binary or the
 * 24-hour bit does not convert them, on the chip or here: whoever changes it
 * sets the time again. In 12-hour mode bit 7 of the hours is PM. An alarm byte
 * of C0h or more matches anything.
 *
 * An update happens between two instructions here, so there is never one in
 * progress to see and bit 7 of register A always reads 0. The square-wave output
 * is not modelled, nor the dividers for a faster crystal: whatever is in the
 * divider bits the clock keeps time, unless they hold it in reset (11x).
 *
 * Time is fed in by the owner as seconds (`advance`). The interrupt pin is
 * `irqLine`; an owner that only wants to know the alarm went off, as a machine
 * that is switched on by it does, asks `takeAlarm`.
 *
 * Reference: Motorola MC146818 data sheet.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

const SEC = 0, SEC_ALARM = 1, MIN = 2, MIN_ALARM = 3, HOUR = 4, HOUR_ALARM = 5;
const WEEKDAY = 6, DAY = 7, MONTH = 8, YEAR = 9;
const REG_A = 0x0a, REG_B = 0x0b, REG_C = 0x0c, REG_D = 0x0d;
const RAM_START = 0x0e;
const SIZE = 64;

const A_DIVIDER_RESET = 0x60;

const B_SET = 0x80;
const B_PIE = 0x40;
const B_AIE = 0x20;
const B_UIE = 0x10;
const B_SQWE = 0x08;
const B_BINARY = 0x04;
const B_24H = 0x02;
const B_DSE = 0x01;

const C_IRQ = 0x80;
const C_PERIODIC = 0x40;
const C_ALARM = 0x20;
const C_UPDATE = 0x10;

const HOUR_PM = 0x80;
/** An alarm byte with both top bits set matches every value. */
const DONT_CARE = 0xc0;

const DAY_SECONDS = 86400;
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export interface ClockTime {
  readonly year: number; readonly month: number; readonly day: number;
  /** 0 = Sunday. */
  readonly weekday: number;
  readonly hour: number; readonly min: number; readonly sec: number;
}

export class Mc146818 {
  private readonly regs = new Uint8Array(SIZE);
  /** The fifty bytes of RAM, for an owner that keeps them. */
  readonly ram = this.regs.subarray(RAM_START);
  /** The address latch. */
  private index = 0;
  /** Seconds accumulated towards the next update, and the next periodic tick. */
  private frac = 0;
  private periodic = 0;
  /** The hour daylight saving gave back has been had: do not give it again. */
  private fellBack = false;
  private alarmHit = false;

  constructor() {
    // The registers come up unset. A running divider is what any driver leaves.
    this.regs[REG_A] = 0x20;
    this.regs[DAY] = this.regs[MONTH] = this.regs[WEEKDAY] = 1;
  }

  /** The RESET pin: interrupts and the square wave go off. The time, the RAM and
   *  the rest of the registers stay. */
  resetPin(): void {
    this.regs[REG_B] &= ~(B_PIE | B_AIE | B_UIE | B_SQWE);
    this.regs[REG_C] = 0;
  }

  // ── Bus ──────────────────────────────────────────────────────────────────

  /** Latch the address (six bits). */
  select(value: number): void { this.index = value & (SIZE - 1); }

  /** Read the selected byte. Register C is cleared by it. */
  readData(): number {
    switch (this.index) {
      case REG_A: return this.regs[REG_A] & 0x7f;
      case REG_C: {
        const value = this.regs[REG_C];
        this.regs[REG_C] = 0;
        return value;
      }
      case REG_D: return 0x80;
      default: return this.regs[this.index];
    }
  }

  /** Write the selected byte. */
  writeData(value: number): void {
    value &= 0xff;
    switch (this.index) {
      case REG_A: {
        const held = this.dividerHeld;
        this.regs[REG_A] = value & 0x7f;
        // The first update comes half a second after the divider is let go.
        if (held && !this.dividerHeld) this.frac = 0.5;
        return;
      }
      case REG_B:
        // Setting SET also turns the update-ended interrupt off.
        this.regs[REG_B] = value & B_SET ? value & ~B_UIE : value;
        this.updateIrqFlag();
        return;
      case REG_C:
      case REG_D:
        return;
      default:
        this.regs[this.index] = value;
    }
  }

  /** The /IRQ pin, as asserted or not. */
  get irqLine(): boolean { return (this.regs[REG_C] & C_IRQ) !== 0; }

  /** Whether the alarm has raised its interrupt since last asked. */
  takeAlarm(): boolean {
    const hit = this.alarmHit;
    this.alarmHit = false;
    return hit;
  }

  // ── Time ─────────────────────────────────────────────────────────────────

  private get dividerHeld(): boolean { return (this.regs[REG_A] & A_DIVIDER_RESET) === A_DIVIDER_RESET; }

  private decode(raw: number): number {
    return this.regs[REG_B] & B_BINARY ? raw : (raw >> 4) * 10 + (raw & 0x0f);
  }

  private encode(n: number): number {
    return this.regs[REG_B] & B_BINARY ? n : (Math.floor(n / 10) << 4) | n % 10;
  }

  private get hour(): number {
    const raw = this.regs[HOUR];
    if (this.regs[REG_B] & B_24H) return this.decode(raw);
    return this.decode(raw & 0x7f) % 12 + (raw & HOUR_PM ? 12 : 0);
  }

  private set hour(h: number) {
    if (this.regs[REG_B] & B_24H) {
      this.regs[HOUR] = this.encode(h);
      return;
    }
    this.regs[HOUR] = this.encode(h % 12 === 0 ? 12 : h % 12) | (h >= 12 ? HOUR_PM : 0);
  }

  /** Set the clock to a calendar date and time, in the format register B asks for. */
  setTime(t: ClockTime): void {
    const { regs } = this;
    regs[SEC] = this.encode(t.sec);
    regs[MIN] = this.encode(t.min);
    this.hour = t.hour;
    regs[WEEKDAY] = this.encode(t.weekday % 7 + 1);
    regs[DAY] = this.encode(t.day);
    regs[MONTH] = this.encode(t.month);
    regs[YEAR] = this.encode(t.year % 100);
    this.frac = 0;
    this.fellBack = false;
  }

  /** The clock as plain numbers, whatever format it is kept in. */
  getTime(): ClockTime {
    const { regs } = this;
    return {
      year: this.decode(regs[YEAR]), month: this.decode(regs[MONTH]), day: this.decode(regs[DAY]),
      weekday: this.decode(regs[WEEKDAY]) - 1,
      hour: this.hour, min: this.decode(regs[MIN]), sec: this.decode(regs[SEC]),
    };
  }

  /** Let `seconds` of real time pass. */
  advance(seconds: number): void {
    if (this.dividerHeld) return;
    this.advancePeriodic(seconds);
    this.frac += seconds;
    // Whole days go by at once. The last is taken a second at a time, so an
    // alarm at any time of day is still met.
    while (this.frac >= 2 * DAY_SECONDS) {
      this.frac -= DAY_SECONDS;
      if ((this.regs[REG_B] & B_SET) === 0) this.nextDay();
    }
    while (this.frac >= 1) {
      this.frac -= 1;
      this.update();
    }
  }

  private advancePeriodic(seconds: number): void {
    const rate = this.regs[REG_A] & 0x0f;
    if (rate === 0) return;
    // 1 and 2 repeat 8 and 9; from 3 up each rate is half the one before.
    const period = 2 ** ((rate < 3 ? rate + 7 : rate) - 1) / 32768;
    this.periodic += seconds;
    if (this.periodic < period) return;
    this.periodic %= period;
    this.raise(C_PERIODIC);
  }

  /** The once-a-second update. */
  private update(): void {
    const { regs } = this;
    if (regs[REG_B] & B_SET) return;
    this.tickSecond();
    if (this.atAlarm) {
      this.raise(C_ALARM);
      if (regs[REG_B] & B_AIE) this.alarmHit = true;
    }
    this.raise(C_UPDATE);
  }

  private get atAlarm(): boolean {
    const { regs } = this;
    return (regs[SEC_ALARM] >= DONT_CARE || regs[SEC_ALARM] === regs[SEC])
      && (regs[MIN_ALARM] >= DONT_CARE || regs[MIN_ALARM] === regs[MIN])
      && (regs[HOUR_ALARM] >= DONT_CARE || regs[HOUR_ALARM] === regs[HOUR]);
  }

  private raise(flag: number): void {
    this.regs[REG_C] |= flag;
    this.updateIrqFlag();
  }

  /** Each enable sits at the same bit in B as its flag does in C. */
  private updateIrqFlag(): void {
    const { regs } = this;
    if (regs[REG_C] & regs[REG_B] & (C_PERIODIC | C_ALARM | C_UPDATE)) regs[REG_C] |= C_IRQ;
    else regs[REG_C] &= ~C_IRQ;
  }

  private tickSecond(): void {
    const { regs } = this;
    const sec = this.decode(regs[SEC]) + 1;
    regs[SEC] = this.encode(sec < 60 ? sec : 0);
    if (sec < 60) return;
    const min = this.decode(regs[MIN]) + 1;
    regs[MIN] = this.encode(min < 60 ? min : 0);
    if (min < 60) return;
    let hour = this.hour + 1;
    if (hour === 2 && regs[REG_B] & B_DSE) hour = this.daylightSaving();
    this.hour = hour < 24 ? hour : 0;
    if (hour >= 24) this.nextDay();
  }

  /** The hour after 1:59:59 with daylight saving on: 3 on the last Sunday in
   *  April, and 1 again, once, on the last Sunday in October. */
  private daylightSaving(): number {
    const { weekday, day, month } = this.getTime();
    if (weekday !== 0) return 2;
    if (month === 4 && day > 23) return 3;
    if (month === 10 && day > 24 && !this.fellBack) {
      this.fellBack = true;
      return 1;
    }
    return 2;
  }

  private nextDay(): void {
    const { regs } = this;
    this.fellBack = false;
    regs[WEEKDAY] = this.encode(this.decode(regs[WEEKDAY]) % 7 + 1);
    const month = this.decode(regs[MONTH]);
    const year = this.decode(regs[YEAR]);
    const last = month === 2 && year % 4 === 0 ? 29 : MONTH_DAYS[(month + 11) % 12];
    const day = this.decode(regs[DAY]) + 1;
    regs[DAY] = this.encode(day <= last ? day : 1);
    if (day <= last) return;
    regs[MONTH] = this.encode(month < 12 ? month + 1 : 1);
    if (month < 12) return;
    regs[YEAR] = this.encode((year + 1) % 100);
  }

  // ── Snapshot state ────────────────────────────────────────────────────────

  saveState(w: StateSink): void {
    w.raw(this.regs);
    w.u8(this.index);
    w.f64(this.frac); w.f64(this.periodic);
    w.bool(this.fellBack); w.bool(this.alarmHit);
  }

  loadState(r: StateSource): void {
    r.rawInto(this.regs);
    this.index = r.u8() & (SIZE - 1);
    this.frac = r.f64(); this.periodic = r.f64();
    this.fellBack = r.bool(); this.alarmHit = r.bool();
  }
}
