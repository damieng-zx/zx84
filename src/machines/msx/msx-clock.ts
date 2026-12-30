/**
 * MsxClock — the MSX2's battery-backed clock, an RP-5C01 behind two ports.
 *
 * Port 0xB4 latches the register number and 0xB5 reads and writes that
 * register; the chip is four bits wide, so the upper half of a read floats
 * high. Besides the time it keeps the machine's `SET` options (screen, title,
 * prompt, password) in 26 nibbles of RAM.
 *
 * The clock follows the host's local time, not emulated time, so turbo does not
 * make it race, and summer time comes and goes with the host's. Its two-digit year counts from 1980, as MSX BASIC's GET DATE and
 * MSX-DOS both take it.
 */

import { Tc8521 } from '@/cores/tc8521.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

const EPOCH_YEAR = 1980;

/** Longest the clock is wound on in one go, in seconds: ten years. */
const CATCH_UP_LIMIT = 10 * 366 * 86400;

/** Seconds the host's clock must go back by to count as having been put back. */
const PUT_BACK = 60;

/** Mode register: clock running, register page 0. */
const MODE_REG = 0x0D;
const MODE_RUNNING = 0x08;

function hostLocalTime(): number {
  const now = new Date();
  return now.getTime() - now.getTimezoneOffset() * 60_000;
}

export class MsxClock {
  /** Register compatible with the RP-5C01. */
  readonly chip = new Tc8521();
  /** Register number latched through port 0xB4. */
  address = 0;
  /** Something was set since the owner last cleared this. */
  changed = false;
  private lastWall: number;

  /** `wallClock` is the host's local time in milliseconds. */
  constructor(private readonly wallClock: () => number = hostLocalTime) {
    this.lastWall = this.wallClock();
    this.setTime(this.lastWall);
    this.chip.write(MODE_REG, MODE_RUNNING);
  }

  /** Port 0xB4 write. */
  select(val: number): void { this.address = val & 0x0F; }

  /** Port 0xB5 read. */
  read(): number {
    this.sync();
    return 0xF0 | this.chip.read(this.address);
  }

  /** Port 0xB5 write. */
  write(val: number): void {
    this.sync();
    const { address, chip } = this;
    const before = chip.read(address);
    chip.write(address, val);
    // The mode register only picks a page; BASIC writes it all the time.
    if (address < MODE_REG && chip.read(address) !== before) this.changed = true;
  }

  /** Set the chip to a local time in milliseconds. */
  private setTime(local: number): void {
    const t = new Date(local);
    this.chip.setTime({
      year: t.getUTCFullYear() - EPOCH_YEAR, month: t.getUTCMonth() + 1, day: t.getUTCDate(),
      weekday: t.getUTCDay(), hour: t.getUTCHours(), min: t.getUTCMinutes(), sec: t.getUTCSeconds(),
    });
  }

  /** Bring the chip up to the host's time. It cannot count down, so when the
   *  host's clock is put back it is set to its own time less the difference. */
  private sync(): void {
    const now = this.wallClock();
    const seconds = (now - this.lastWall) / 1000;
    if (seconds < 0 && seconds > -PUT_BACK) return;
    this.lastWall = now;
    if (seconds > 0) {
      this.chip.advance(Math.min(seconds, CATCH_UP_LIMIT));
    } else if (seconds < 0) {
      const t = this.chip.getTime();
      this.setTime(Date.UTC(EPOCH_YEAR + t.year, t.month - 1, t.day, t.hour, t.min, t.sec) + seconds * 1000);
    }
  }

  /** The time the state was taken goes with it: the battery keeps the clock
   *  running until it is loaded. */
  saveState(w: StateWriter): void {
    this.sync();
    w.f64(this.lastWall);
    w.u8(this.address);
    this.chip.saveState(w);
  }

  loadState(r: StateReader): void {
    this.lastWall = r.f64();
    this.address = r.u8() & 0x0F;
    this.chip.loadState(r);
    this.sync();
  }
}
