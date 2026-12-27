/**
 * The NC100's two-channel beeper: a pair of square-wave tone generators in the
 * gate array, written at ports 50h-53h.
 *
 * Channel A is 50h (period low) and 51h (period high), channel B 52h and 53h.
 * Bit 7 of a high byte turns its channel off (1 = off) and the other seven bits
 * are the top of a 15-bit period; both reset to FFh, off. A channel with period
 * P toggles every P x 1.6276µs, so it sounds at 1,000,000 / (P x 2 x 1.6276) Hz.
 *
 * `advance(tStates)` runs both generators on and returns the mean output over
 * that span, 0..1, ready for the mixer's level accumulator.
 */

import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { NC100_BEEPER_UNIT_SECONDS } from './constants.ts';

class Tone {
  period = 0x7fff;
  off = true;
  private level = 0;
  private remaining = 0;

  setLow(v: number): void { this.period = (this.period & 0x7f00) | (v & 0xff); }
  setHigh(v: number): void {
    this.period = (this.period & 0x00ff) | ((v & 0x7f) << 8);
    this.off = (v & 0x80) !== 0;
    if (this.off) { this.level = 0; this.remaining = 0; }
  }

  saveState(w: StateWriter): void {
    w.u16(this.period); w.bool(this.off); w.u8(this.level); w.f64(this.remaining);
  }

  loadState(r: StateReader): void {
    this.period = r.u16(); this.off = r.bool(); this.level = r.u8() & 1; this.remaining = r.f64();
  }

  /** Run for `dt` T-states; returns the output integrated over them. */
  run(dt: number, half: number): number {
    if (this.off) return 0;
    let sum = 0;
    let left = dt;
    if (this.remaining <= 0) this.remaining = half;
    while (left > 0) {
      const step = left < this.remaining ? left : this.remaining;
      sum += this.level * step;
      left -= step;
      this.remaining -= step;
      if (this.remaining <= 0) {
        this.level ^= 1;
        this.remaining += half;
      }
    }
    return sum;
  }
}

export class Nc100Beeper {
  readonly a = new Tone();
  readonly b = new Tone();
  /** T-states per tone-clock unit. */
  private readonly unit: number;

  constructor(cpuClock: number) {
    this.unit = cpuClock * NC100_BEEPER_UNIT_SECONDS;
  }

  reset(): void {
    for (const t of [this.a, this.b]) { t.period = 0x7fff; t.off = true; t.setHigh(0xff); }
  }

  /** Write register `reg` (0-3) of the 50h block. */
  write(reg: number, value: number): void {
    switch (reg & 3) {
      case 0: this.a.setLow(value); break;
      case 1: this.a.setHigh(value); break;
      case 2: this.b.setLow(value); break;
      default: this.b.setHigh(value);
    }
  }

  /** At least one channel is sounding. */
  get audible(): boolean { return !this.a.off || !this.b.off; }

  /** Frequency of a channel in Hz (0 when off), from the datasheet formula. */
  static frequency(period: number): number {
    return period === 0 ? 0 : 1_000_000 / (period * 2 * 1.6276);
  }

  /** Run `dt` T-states; returns the mean of the two channels' outputs, 0..1. */
  advance(dt: number): number {
    if (dt <= 0 || !this.audible) return 0;
    const ha = Math.max(1, this.a.period) * this.unit;
    const hb = Math.max(1, this.b.period) * this.unit;
    return (this.a.run(dt, ha) + this.b.run(dt, hb)) / (2 * dt);
  }
}
