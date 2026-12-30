/**
 * The Apple III's two joystick ports.
 *
 * One analogue converter, a capacitor and a comparator, serves both. Software
 * picks an input with the switches at $C058-$C05B and $C05E/$C05F, charges
 * the capacitor from it ($C05C), then lets it run down at a steady rate
 * ($C05D) and times how long the comparator ($C066, bit 7) stays high.
 */

import { AnalogSticks, axisToRange } from '@/machines/shared/analog-stick.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { APPLE3_TICK_CLOCK } from './constants.ts';

/** The converter runs down by one of its counts in 1/950000 s. */
const TICKS_PER_COUNT = APPLE3_TICK_CLOCK / 950_000;
/** Counts it must have charged for before the reading depends on the input. */
const SETTLED = 82;
const COUNTS_PER_STEP = 7;
const OFFSET = -100;

export class Apple3Joysticks {
  readonly sticks = new AnalogSticks(2);
  private readonly buttons = [[false, false], [false, false]];
  /** The input selected: bits 0-2. */
  private select = 0;
  private chargedAt = 0;
  private rampEnd = 0;

  /** An access to $C058-$C05F at tick `t`. */
  access(offset: number, t: number): void {
    const on = (offset & 1) !== 0;
    switch (offset & 6) {
      case 0: this.setSelect(0, on); break;
      case 2: this.setSelect(2, on); break;
      case 6: this.setSelect(1, on); break;
      default:
        if (!on) { this.chargedAt = t; this.rampEnd = Infinity; return; }
        if (this.rampEnd !== Infinity) return;
        this.rampEnd = t + this.counts(t) * TICKS_PER_COUNT;
    }
  }

  private setSelect(bit: number, on: boolean): void {
    this.select = on ? this.select | (1 << bit) : this.select & ~(1 << bit);
  }

  private counts(t: number): number {
    const charged = (t - this.chargedAt) / TICKS_PER_COUNT;
    return Math.max(0, charged > SETTLED ? charged + COUNTS_PER_STEP * this.position + OFFSET : charged);
  }

  /** The selected input, 0-255. X is 0 at the left, Y is 0 at the bottom. */
  get position(): number {
    const { sticks } = this;
    switch (this.select) {
      case 1: return axisToRange(sticks.x(0), 255, false);
      case 2: return axisToRange(sticks.y(0), 255, true);
      case 4: return axisToRange(sticks.x(1), 255, false);
      case 5: return axisToRange(sticks.y(1), 255, true);
      default: return 127;
    }
  }

  /** The comparator: high while the capacitor is charged. */
  timing(t: number): boolean { return t < this.rampEnd; }

  press(dir: string, pressed: boolean, player: number): boolean {
    if (dir === 'fire' || dir === 'fire2') {
      const pad = this.buttons[player];
      if (!pad) return false;
      pad[dir === 'fire' ? 0 : 1] = pressed;
      return true;
    }
    return this.sticks.press(dir, pressed, player);
  }

  button(player: number, n: number): boolean { return this.buttons[player][n]; }
  get selected(): number { return this.select; }

  release(): void {
    this.sticks.reset();
    for (const pad of this.buttons) pad.fill(false);
  }

  reset(): void {
    this.release();
    this.select = this.chargedAt = this.rampEnd = 0;
  }

  saveState(w: StateWriter): void {
    this.sticks.saveState(w);
    for (const pad of this.buttons) for (const on of pad) w.bool(on);
    w.u8(this.select); w.f64(this.chargedAt); w.f64(this.rampEnd);
  }

  loadState(r: StateReader): void {
    this.sticks.loadState(r);
    for (const pad of this.buttons) for (let i = 0; i < 2; i++) pad[i] = r.bool();
    this.select = r.u8() & 7; this.chargedAt = r.f64(); this.rampEnd = r.f64();
  }
}
