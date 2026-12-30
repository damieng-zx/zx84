/**
 * The Apple III's disk drives.
 *
 * The controller on the board is the Disk II's, sequencer and all, at
 * $C0E0-$C0EF. What it adds is the drives: one inside the machine and up to
 * three outside on one cable. $C0EA and $C0EB, which pick drive 1 or 2 on an
 * Apple II, pick the internal drive or the cable, and eight more switches at
 * $C0D0-$C0D7 say which drive on the cable, and whether the internal drive
 * is enabled:
 *
 *   $C0D0/$C0D1  external select 2 off / on    drive 2 = 1 on, 2 off
 *   $C0D2/$C0D3  external select 1 off / on    drive 3 = 2 on, 1 off
 *   $C0D4/$C0D5  internal drive on / off       drive 4 = both on
 */

import { Disk2 } from '@/machines/shared/apple/disk2.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { APPLE3_TICK_CLOCK } from './constants.ts';

export const APPLE3_MAX_DRIVES = 4;

export class Apple3Disk extends Disk2 {
  /** Drives connected, the internal one included. */
  fitted = APPLE3_MAX_DRIVES;
  private external = false;
  private internalOn = true;
  /** The external selects, which make the unit number: bit 0 is select 2, bit 1
   *  select 1, and 0 is no drive. */
  private selects = 0;

  constructor(cpuCycles: (write?: boolean) => number) {
    super(cpuCycles, { drives: APPLE3_MAX_DRIVES, clock: APPLE3_TICK_CLOCK, unitsPerCycle: 4 });
  }

  /** An access to $C0D0-$C0D7. */
  selectSwitch(offset: number, write: boolean): void {
    this.sync(write);
    const on = (offset & 1) !== 0;
    switch (offset >> 1) {
      case 0: this.selects = on ? this.selects | 1 : this.selects & ~1; break;
      case 1: this.selects = on ? this.selects | 2 : this.selects & ~2; break;
      case 2: this.internalOn = !on; break;
      default: return;
    }
    this.connect();
  }

  protected override driveSwitch(position: 0 | 1): void {
    this.external = position === 1;
    this.connect();
  }

  private connect(): void {
    const unit = this.external ? this.selects : 0;
    this.enabled = this.external ? unit !== 0 && unit < this.fitted : this.internalOn;
    if (this.enabled) this.selectDrive(unit);
  }

  override reset(): void {
    super.reset();
    this.external = false;
    this.internalOn = true;
    this.selects = 0;
    this.enabled = true;
  }

  /** What the select switches say, for the debugger. */
  get selection(): string {
    if (!this.external) return this.internalOn ? 'internal drive' : 'internal drive, switched off';
    const unit = this.selects;
    return unit === 0 ? 'external, none selected' : `external drive ${unit + 1}${unit < this.fitted ? '' : ' (not connected)'}`;
  }

  override saveState(w: StateWriter): void {
    super.saveState(w);
    w.bool(this.external); w.bool(this.internalOn); w.u8(this.selects);
  }

  override loadState(r: StateReader): void {
    super.loadState(r);
    this.external = r.bool(); this.internalOn = r.bool(); this.selects = r.u8() & 3;
    this.connect();
  }
}
