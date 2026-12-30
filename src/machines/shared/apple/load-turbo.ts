/**
 * "Turbo while loading" for a machine with Disk II drives: it runs flat out
 * while the CPU takes bytes off a turning disk.
 *
 * Only a drive with a disk in it counts. An Apple II with an empty drive polls
 * the controller for ever, and would run flat out for ever.
 */

import type { Disk2 } from './disk2.ts';

/** Frames without a byte off the disk before it lets go: long enough for a
 *  seek, or a program working out what to read next. */
const HOLD = 25;

export class LoadTurbo {
  private enabled = false;
  /** Frames left to run. */
  private frames = 0;

  /** `onEnd` hears of each run's end, for the sound its frames did not make. */
  constructor(private readonly disk: Disk2, private readonly onEnd: () => void) {}

  get active(): boolean { return this.frames > 0; }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.stop();
  }

  /** Once at the end of each frame. */
  endFrame(): void {
    const reads = this.disk.dataReads;
    this.disk.dataReads = 0;
    if (this.enabled && reads > 0) this.frames = HOLD;
    else if (this.frames === 1) this.stop();
    else if (this.frames > 0) this.frames--;
  }

  stop(): void {
    this.disk.dataReads = 0;
    if (this.frames === 0) return;
    this.frames = 0;
    this.onEnd();
  }
}
