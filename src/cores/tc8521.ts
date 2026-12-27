/**
 * Toshiba TC8521 real-time clock (register-compatible with the Ricoh RP-5C01).
 *
 * Sixteen 4-bit registers, four pages. Registers D, E and F are common to every
 * page; the rest depend on the page the mode register selects:
 *
 *   page 0  clock   0/1 seconds   2/3 minutes   4/5 hours   6 weekday
 *                   7/8 day       9/A month      B/C year (units / tens, BCD)
 *   page 1  alarm   2/3 minutes   4/5 hours      6 weekday   7/8 day
 *                   A 12/24-hour select (bit 0 = 24-hour)
 *                   B leap-year counter (0 = this is a leap year)
 *   page 2, 3       thirteen nibbles of RAM (registers 0–C)
 *
 *   D  mode   bits 1–0 page · bit 2 alarm enable · bit 3 timer (clock) enable
 *   E  test   write-only
 *   F  reset  write-only. bit 1 resets the sub-second divider, bit 0 clears the
 *             alarm registers; bits 3 and 2 gate the 1 Hz and 16 Hz outputs.
 *
 * The clock only counts while the timer-enable bit is set. In 12-hour mode the
 * tens-of-hours register carries AM/PM in bit 1 (1 = PM) and the hour runs
 * 12, 1 … 11. The year is two digits, and February has 29 days only while the
 * leap-year counter is 0; the counter advances at each year rollover.
 *
 * The alarm fires when the clock reaches the minute, hour, day and weekday in
 * the alarm registers, if the alarm is enabled in the mode register. A register
 * left alone since the alarm registers were last cleared takes no part: the
 * datasheet does not say so in words, but the Amstrad NC100's firmware depends on
 * it, clearing them and then setting the day, hour and minute but never the
 * weekday. The owner collects the event with `takeAlarm`.
 *
 * Not modelled: the 1 Hz / 16 Hz pulses the alarm pin can carry instead, how long
 * the pin stays low, and the test register's effect. Those registers all store
 * and read back.
 *
 * Time is fed in by the owner as seconds (`advance`) — the chip's own
 * 32.768 kHz crystal is the owner's wall-clock or emulated frame time.
 *
 * Reference: Toshiba TC8521AP datasheet; layout cross-checked against the
 * RP-5C01. The register map here is from the common RP-5C01 description and
 * has not been compared with the TC8521 datasheet itself.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

const MODE_TIMER_EN = 0x08;
const MODE_ALARM_EN = 0x04;
const RESET_DIVIDER = 0x02;
const RESET_ALARM = 0x01;

/** Alarm fields that have been written since the alarm registers were cleared. */
const ALARM_MIN = 0x01;
const ALARM_HOUR = 0x02;
const ALARM_WEEKDAY = 0x04;
const ALARM_DAY = 0x08;

/** Days in each month of a non-leap year. */
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export class Tc8521 {
  /** The clock registers as plain numbers. */
  private sec = 0;
  private min = 0;
  private hour = 0;        // 0–23, whatever the 12/24 setting
  private weekday = 0;
  private day = 1;
  private month = 1;
  private year = 0;        // 0–99
  private leap = 0;        // 0–3; 0 = this year is a leap year

  private alarmMin = 0;
  private alarmHour = 0;
  private alarmWeekday = 0;
  private alarmDay = 0;
  private alarmFields = 0;
  private alarmHit = false;
  private hour24 = true;

  private mode = 0;
  private test = 0;
  private resetReg = 0;
  private readonly ram = new Uint8Array(32);   // pages 2 and 3, registers 0–C

  /** Seconds accumulated towards the next whole second. */
  private frac = 0;

  constructor() { this.reset(); }

  /** Power-on state. The chip keeps its time on its own battery, so a machine
   *  reset does not call this. */
  reset(): void {
    this.sec = this.min = this.hour = this.weekday = 0;
    this.day = 1; this.month = 1; this.year = 0; this.leap = 0;
    this.clearAlarm();
    this.alarmHit = false;
    this.hour24 = true;
    this.mode = 0;
    this.test = 0;
    this.resetReg = 0;
    this.ram.fill(0);
    this.frac = 0;
  }

  /** Set the clock to a calendar date and time (two-digit year; leap counter
   *  derived from the full year). */
  setTime(d: { year: number; month: number; day: number; weekday: number;
    hour: number; min: number; sec: number }): void {
    this.year = d.year % 100;
    this.leap = d.year % 4;
    this.month = d.month; this.day = d.day; this.weekday = d.weekday % 7;
    this.hour = d.hour; this.min = d.min; this.sec = d.sec;
    this.frac = 0;
  }

  /** The clock as plain numbers (24-hour), for tests and the machine's own use. */
  getTime(): { year: number; month: number; day: number; weekday: number;
    hour: number; min: number; sec: number; leap: number } {
    return {
      year: this.year, month: this.month, day: this.day, weekday: this.weekday,
      hour: this.hour, min: this.min, sec: this.sec, leap: this.leap,
    };
  }

  /** Let `seconds` of real time pass. Counts only while the timer is enabled. */
  advance(seconds: number): void {
    if ((this.mode & MODE_TIMER_EN) === 0) return;
    this.frac += seconds;
    while (this.frac >= 1) {
      this.frac -= 1;
      this.tickSecond();
    }
  }

  private clearAlarm(): void {
    this.alarmMin = this.alarmHour = this.alarmWeekday = this.alarmDay = 0;
    this.alarmFields = 0;
  }

  /** The clock is at the time in the alarm registers. */
  private get atAlarm(): boolean {
    const f = this.alarmFields;
    return f !== 0
      && ((f & ALARM_MIN) === 0 || this.min === this.alarmMin)
      && ((f & ALARM_HOUR) === 0 || this.hour === this.alarmHour)
      && ((f & ALARM_WEEKDAY) === 0 || this.weekday === this.alarmWeekday)
      && ((f & ALARM_DAY) === 0 || this.day === this.alarmDay);
  }

  /** Whether the alarm has gone off since last asked. */
  takeAlarm(): boolean {
    const hit = this.alarmHit;
    this.alarmHit = false;
    return hit;
  }

  private daysInMonth(): number {
    if (this.month === 2 && this.leap === 0) return 29;
    return MONTH_DAYS[(this.month - 1) % 12];
  }

  private tickSecond(): void {
    if (++this.sec < 60) return;
    this.sec = 0;
    this.tickMinute();
    if ((this.mode & MODE_ALARM_EN) !== 0 && this.atAlarm) this.alarmHit = true;
  }

  private tickMinute(): void {
    if (++this.min < 60) return;
    this.min = 0;
    if (++this.hour < 24) return;
    this.hour = 0;
    this.weekday = (this.weekday + 1) % 7;
    if (++this.day <= this.daysInMonth()) return;
    this.day = 1;
    if (++this.month <= 12) return;
    this.month = 1;
    this.year = (this.year + 1) % 100;
    this.leap = (this.leap + 1) & 3;
  }

  // ── Register encoding ─────────────────────────────────────────────────────

  /** Hours as the tens register holds them: BCD tens, with PM in bit 1 in 12-hour mode. */
  private hourRegs(h: number): [number, number] {
    if (this.hour24) return [h % 10, Math.floor(h / 10)];
    const pm = h >= 12 ? 1 : 0;
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return [h12 % 10, Math.floor(h12 / 10) | (pm << 1)];
  }

  private hourFromRegs(units: number, tens: number): number {
    // Not held to 23: the two digits are written one at a time, in either order.
    if (this.hour24) return (tens & 3) * 10 + units;
    const h12 = (tens & 1) * 10 + units;
    return (h12 % 12) + ((tens & 2) ? 12 : 0);
  }

  // ── Bus interface ────────────────────────────────────────────────────────

  /** Read register `addr` (0–15). Only the low four bits are driven. */
  read(addr: number): number {
    addr &= 15;
    if (addr === 0x0D) return this.mode;
    if (addr >= 0x0E) return 0;                 // test and reset registers are write-only
    switch (this.mode & 3) {
      case 0: return this.readClock(addr);
      case 1: return this.readAlarm(addr);
      default: return addr <= 0x0C ? this.ram[((this.mode & 1) << 4) | addr] & 15 : 0;
    }
  }

  private readClock(a: number): number {
    switch (a) {
      case 0: return this.sec % 10;
      case 1: return Math.floor(this.sec / 10);
      case 2: return this.min % 10;
      case 3: return Math.floor(this.min / 10);
      case 4: return this.hourRegs(this.hour)[0];
      case 5: return this.hourRegs(this.hour)[1];
      case 6: return this.weekday;
      case 7: return this.day % 10;
      case 8: return Math.floor(this.day / 10);
      case 9: return this.month % 10;
      case 10: return Math.floor(this.month / 10);
      case 11: return this.year % 10;
      case 12: return Math.floor(this.year / 10);
      default: return 0;
    }
  }

  private readAlarm(a: number): number {
    switch (a) {
      case 2: return this.alarmMin % 10;
      case 3: return Math.floor(this.alarmMin / 10);
      case 4: return this.hourRegs(this.alarmHour)[0];
      case 5: return this.hourRegs(this.alarmHour)[1];
      case 6: return this.alarmWeekday;
      case 7: return this.alarmDay % 10;
      case 8: return Math.floor(this.alarmDay / 10);
      case 10: return this.hour24 ? 1 : 0;
      case 11: return this.leap;
      default: return 0;
    }
  }

  /** Write register `addr` (0–15); only the low four bits are taken. */
  write(addr: number, value: number): void {
    addr &= 15;
    value &= 15;
    if (addr === 0x0D) { this.mode = value; return; }
    if (addr === 0x0E) { this.test = value; return; }
    if (addr === 0x0F) {
      this.resetReg = value;
      if (value & RESET_DIVIDER) this.frac = 0;
      if (value & RESET_ALARM) this.clearAlarm();
      return;
    }
    switch (this.mode & 3) {
      case 0: this.writeClock(addr, value); break;
      case 1: this.writeAlarm(addr, value); break;
      default: if (addr <= 0x0C) this.ram[((this.mode & 1) << 4) | addr] = value;
    }
  }

  private writeClock(a: number, v: number): void {
    switch (a) {
      case 0: this.sec = Math.min(59, Math.floor(this.sec / 10) * 10 + v % 10); break;
      case 1: this.sec = Math.min(59, (v & 7) * 10 + this.sec % 10); break;
      case 2: this.min = Math.min(59, Math.floor(this.min / 10) * 10 + v % 10); break;
      case 3: this.min = Math.min(59, (v & 7) * 10 + this.min % 10); break;
      case 4: {
        const [, tens] = this.hourRegs(this.hour);
        this.hour = this.hourFromRegs(v % 10, tens);
        break;
      }
      case 5: {
        const [units] = this.hourRegs(this.hour);
        this.hour = this.hourFromRegs(units, v);
        break;
      }
      case 6: this.weekday = v & 7; if (this.weekday > 6) this.weekday = 6; break;
      case 7: this.day = Math.floor(this.day / 10) * 10 + v % 10; break;
      case 8: this.day = (v & 3) * 10 + this.day % 10; break;
      case 9: this.month = Math.floor(this.month / 10) * 10 + v % 10; break;
      case 10: this.month = (v & 1) * 10 + this.month % 10; break;
      case 11: this.year = Math.floor(this.year / 10) * 10 + v % 10; break;
      case 12: this.year = (v % 10) * 10 + this.year % 10; break;
    }
  }

  private writeAlarm(a: number, v: number): void {
    if (a >= 2 && a <= 8) {
      this.alarmFields |= a <= 3 ? ALARM_MIN : a <= 5 ? ALARM_HOUR : a === 6 ? ALARM_WEEKDAY : ALARM_DAY;
    }
    switch (a) {
      case 2: this.alarmMin = Math.floor(this.alarmMin / 10) * 10 + v % 10; break;
      case 3: this.alarmMin = (v & 7) * 10 + this.alarmMin % 10; break;
      case 4: this.alarmHour = this.hourFromRegs(v % 10, this.hourRegs(this.alarmHour)[1]); break;
      case 5: this.alarmHour = this.hourFromRegs(this.hourRegs(this.alarmHour)[0], v); break;
      case 6: this.alarmWeekday = v & 7; break;
      case 7: this.alarmDay = Math.floor(this.alarmDay / 10) * 10 + v % 10; break;
      case 8: this.alarmDay = (v & 3) * 10 + this.alarmDay % 10; break;
      case 10: this.hour24 = (v & 1) !== 0; break;
      case 11: this.leap = v & 3; break;
    }
  }

  // ── Snapshot state ────────────────────────────────────────────────────────

  saveState(w: StateSink): void {
    w.u8(this.sec); w.u8(this.min); w.u8(this.hour); w.u8(this.weekday);
    w.u8(this.day); w.u8(this.month); w.u8(this.year); w.u8(this.leap);
    w.u8(this.alarmMin); w.u8(this.alarmHour); w.u8(this.alarmWeekday); w.u8(this.alarmDay);
    w.bool(this.hour24);
    w.u8(this.mode); w.u8(this.test); w.u8(this.resetReg);
    w.raw(this.ram);
    w.f64(this.frac);
    w.u8(this.alarmFields); w.bool(this.alarmHit);
  }

  loadState(r: StateSource): void {
    this.sec = r.u8(); this.min = r.u8(); this.hour = r.u8(); this.weekday = r.u8();
    this.day = r.u8(); this.month = r.u8(); this.year = r.u8(); this.leap = r.u8();
    this.alarmMin = r.u8(); this.alarmHour = r.u8();
    this.alarmWeekday = r.u8(); this.alarmDay = r.u8();
    this.hour24 = r.bool();
    this.mode = r.u8(); this.test = r.u8(); this.resetReg = r.u8();
    r.rawInto(this.ram);
    this.frac = r.f64();
    this.alarmFields = r.u8(); this.alarmHit = r.bool();
  }
}
