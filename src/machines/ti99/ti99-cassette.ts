/**
 * The TI-99/4A's cassette port, on the TMS9901's ports: P6 the motor of recorder
 * 1, P9 the sound to record, and P11 the sound played back, squared up to one
 * bit. The console times the gaps between its changes itself.
 *
 * Recorder 2, on P7, can only record on a real console, and is not fitted. Both
 * would write the same signal.
 */

import { AudioCassette } from '@/machines/shared/audio-cassette.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { PulseRecorder } from '@/media/tape/pulse-recorder.ts';
import { TI99_CPU_CLOCK } from './constants.ts';

/** A program is loading if it looks at the tape this often in a frame. A byte
 *  takes 11.6 ms, and the console samples each bit at least once. */
const LOADING_READS = 8;
/** Frames the turbo stays on after the last of those: the pause between the
 *  records of a file. */
const LOADING_HOLD = 25;

export class Ti99Cassette {
  readonly deck = new AudioCassette();
  readonly recorder = new PulseRecorder();
  /** "Turbo while loading" is wanted. */
  turboEnabled = true;
  /** Reads of the tape in this frame. */
  reads = 0;
  private hold = 0;

  reset(): void {
    this.recorder.reset();
    this.reads = this.hold = 0;
  }

  setMotor(on: boolean, tStates: number): void {
    if (on === this.deck.motor) return;
    this.advance(tStates);
    this.deck.motor = on;
  }

  private advance(tStates: number): void { this.deck.advanceTo(tStates / TI99_CPU_CLOCK); }

  /** Bring the tape, and so the level the program reads, up to now. */
  input(tStates: number): void { this.advance(tStates); }

  /** The tape is turning. */
  get running(): boolean { return this.deck.playing && this.deck.motor; }
  /** A program is reading the tape, and turbo is wanted for it. */
  get turbo(): boolean { return this.turboEnabled && this.hold > 0 && this.running; }

  frame(tStates: number): void {
    this.advance(tStates);
    if (this.running && this.reads >= LOADING_READS) this.hold = LOADING_HOLD;
    else if (this.hold > 0) this.hold--;
    this.reads = 0;
  }

  saveState(w: StateWriter, withMedia: boolean): void {
    this.deck.saveState(w, withMedia);
    this.recorder.saveState(w);
  }

  loadState(r: StateReader): void {
    this.deck.loadState(r);
    this.recorder.loadState(r);
    this.reads = this.hold = 0;
  }
}
