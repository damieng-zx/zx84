/**
 * The MZ-80K's built-in cassette deck.
 *
 * The program sees four lines on the 8255 (board.ts). PC3 rising turns the
 * motor off if it is on and on if it is off, PC4 says whether it is running,
 * PC5 is the signal from the tape and PC1 the signal to it.
 *
 * The motor can only run while PLAY is down, and pressing PLAY starts it: the
 * monitor pulses PC3 ten times, and if PC4 is still low prints PLAY and then
 * watches PC4 alone, touching PC3 no more (06B2-06F3).
 *
 * PLAY goes down by itself, once the computer is on: starting up, the monitor
 * raises PC3 (0FC9), which would leave the motor running if it were down
 * already. A tape put in the deck has it down until the user
 * stops the tape, and an empty deck stands for a blank cassette with RECORD
 * and PLAY down, so SAVE just works and LOAD searches as it would on a blank
 * tape. Whatever is written goes to the recorder and not onto the tape in the
 * deck, which stands still meanwhile.
 */

import { TapeDeck } from '@/media/tape/tap.ts';
import { PulseRecorder } from '@/media/tape/pulse-recorder.ts';
import { readTapeBlocks, writeTapeBlocks } from '@/media/tape/tape-block-state.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

/** Reads of port C in a frame that mean a program is timing the tape. The
 *  loader makes several hundred; the cursor and blanking waits, which read
 *  the same port, are kept out by the motor having to be on. */
const TURBO_READS = 50;
/** Frames turbo holds on for after the last busy one, over the short stops
 *  between a header and its data. */
const TURBO_COOLDOWN = 25;

export class Mz80Cassette {
  readonly deck: TapeDeck;
  readonly recorder = new PulseRecorder();
  /** The motor flip-flop. */
  private motorOn = false;
  /** The user has PAUSE or STOP down. */
  userOverride = false;
  /** The program has written to the tape since the motor started. */
  private writing = false;
  /** T-state the deck has been moved to. */
  private deckT = 0;
  /** Reads of the data line since the last frame. */
  private reads = 0;
  private cooldown = 0;

  constructor(cpuClock: number) { this.deck = new TapeDeck(cpuClock); }

  /** PLAY is down. */
  get playDown(): boolean { return this.on && (this.deck.blocks.length === 0 || !this.stopped); }
  /** The computer has been on for a frame. */
  private on = false;
  /** STOP was the last button pressed on a loaded deck. */
  private stopped = false;

  /** PC4: the motor is running. */
  get motor(): boolean { return this.motorOn; }

  /** The tape is moving past the head. */
  get running(): boolean {
    return this.motorOn && !this.writing && this.deck.playing && !this.deck.paused;
  }

  /** A program is reading the tape or writing to it: worth hurrying. */
  get busy(): boolean { return this.cooldown > 0; }

  /** PC3 rose at T-state `t`. */
  pulseMotor(t: number): void {
    this.setMotor(!this.motorOn && this.playDown, t);
  }

  private setMotor(on: boolean, t: number): void {
    if (on === this.motorOn) return;
    this.advanceTo(t);
    this.motorOn = on;
    this.writing = false;
    this.follow(t);
  }

  /** Have the deck move or stand as the motor and the user's buttons say. */
  private follow(t: number): void {
    const { deck } = this;
    this.deckT = t;
    if (deck.blocks.length === 0) return;
    if (this.motorOn && !this.userOverride) {
      if (!deck.playing && deck.position < deck.blocks.length) deck.startPlayback();
      deck.paused = false;
    } else {
      deck.paused = true;
    }
  }

  /** A tape went in: PLAY is down, and a motor left running takes it up. */
  mounted(t: number): void {
    this.stopped = this.userOverride = false;
    this.follow(t);
  }

  /** The user pressed PLAY, or let PAUSE go. */
  played(t: number): void {
    if (this.stopped) {
      this.stopped = false;
      this.motorOn = true;
    }
    this.userOverride = false;
    this.follow(t);
  }

  /** The user pressed STOP: PLAY comes up and the motor stops. */
  stop(t: number): void {
    this.advanceTo(t);
    this.stopped = true;
    this.motorOn = this.writing = false;
  }

  /** Move the tape on to T-state `t`. */
  advanceTo(t: number): void {
    if (this.running && t > this.deckT) this.deck.advance(t - this.deckT);
    this.deckT = t;
  }

  /** PC5 at T-state `t`. */
  read(t: number): boolean {
    this.advanceTo(t);
    this.reads++;
    return this.level;
  }

  /** PC5 without moving anything. */
  get level(): boolean { return this.running && this.deck.earBit !== 0; }

  /** PC1 was written at T-state `t`. */
  write(high: boolean, t: number): void {
    if (!this.motorOn) return;
    if (high && !this.writing) {
      this.advanceTo(t);
      this.writing = true;
    }
    this.recorder.observe(high ? 1 : 0, t);
  }

  /** Once a frame, at T-state `t`. */
  frameTick(t: number): void {
    this.advanceTo(t);
    this.on = true;
    if (this.writing || (this.running && this.reads >= TURBO_READS)) this.cooldown = TURBO_COOLDOWN;
    else if (this.cooldown > 0) this.cooldown--;
    this.reads = 0;
  }

  /** The computer's power went off and on. The tape stays where it is. */
  reset(t: number): void {
    this.motorOn = this.writing = this.on = false;
    this.recorder.reset();
    this.reads = this.cooldown = 0;
    this.follow(t);
  }

  /** `withMedia`: the tape itself too, and where the deck is in it. */
  saveState(w: StateWriter, withMedia: boolean): void {
    w.bool(this.motorOn); w.bool(this.writing);
    w.bool(this.userOverride); w.bool(this.stopped);
    w.f64(this.deckT);
    this.recorder.saveState(w);
    w.bool(withMedia);
    if (!withMedia) return;
    writeTapeBlocks(w, this.deck.blocks);
    this.deck.saveState(w);
  }

  loadState(r: StateReader): void {
    this.motorOn = r.bool(); this.writing = r.bool();
    this.userOverride = r.bool(); this.stopped = r.bool();
    this.deckT = r.f64();
    this.recorder.loadState(r);
    this.on = true;
    this.reads = this.cooldown = 0;
    if (!r.bool()) return;
    this.deck.blocks = readTapeBlocks(r);
    this.deck.loadState(r);
    this.deck.validatePosition();
  }
}
