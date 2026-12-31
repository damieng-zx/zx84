/**
 * The Thomson program recorder. Its motor runs while the system PIA's CA2 is
 * low. The tape input rests high, with the motor off too: the ROMs take a low
 * input then to mean that no recorder is plugged in.
 */

import { TAPE_REF_HZ } from '@/media/tape/tap.ts';
import { MoRecorder, ToRecorder, type K7Family, type K7Recorder } from '@/media/tape/thomson-k7.ts';
import type { TapeSpot } from '@/media/tape/thomson-signal.ts';
import { MotorCassette } from '@/machines/shared/motor-cassette.ts';
import { THOMSON_CPU_CLOCK } from './constants.ts';

export class ThomsonCassette extends MotorCassette {
  /** What the machine has written since the last reset. */
  readonly recorder: K7Recorder;
  /** The tape output, unknown until the machine first drives it. */
  private output: boolean | null = null;

  /** @param family The tapes the machine reads and writes. */
  constructor(readonly family: K7Family) {
    super(THOMSON_CPU_CLOCK);
    const unit = TAPE_REF_HZ / THOMSON_CPU_CLOCK;
    this.recorder = family === 'mo' ? new MoRecorder(unit) : new ToRecorder(unit);
  }

  /** The tape input. */
  get level(): boolean { return !this.running || this.deck.earBit !== 0; }

  /** Where the tape is, or null when it is not at a pulse. */
  get spot(): TapeSpot | null { return this.running ? this.deck.cswPosition() : null; }

  /** The machine's tape output is at `level` at clock `t`. */
  write(level: boolean, t: number): void {
    if (level === this.output) return;
    if (this.output !== null && this.motor) this.recorder.edge(t);
    this.output = level;
  }

  /** Forget the recording: the clock is about to change. */
  forget(): void {
    this.recorder.reset();
    this.output = null;
  }

  override reset(): void {
    super.reset();
    this.forget();
  }
}
