/**
 * The SC-3000's cassette port: 8255 port B bit 7 in, port C bit 4 out.
 *
 * There is no motor relay, so nothing tells the recorder when a program wants
 * the tape, and port B is read for the keyboard as well. The two can be told
 * apart by how they read it. A keyboard scan chooses a row before each read and
 * takes port A with port B. A loader times the signal: it reads port B alone,
 * over and over, with the row left as it was. A long unbroken run of such reads
 * starts a tape that is waiting, and the tape is held again once they stop. That
 * costs the program nothing, since it was not listening.
 *
 * The user's own Stop and Pause win over this until the next Play, and a tape
 * the user started is never held.
 */

import { TapeDeck } from '@/media/tape/tap.ts';
import { PulseRecorder } from '@/media/tape/pulse-recorder.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

/** Reads in a row, at most this far apart, that show a loader. The shortest half
 *  cycle on a tape is 746 T-states, and a loader must look several times in each. */
const POLL_GAP_T = 400;
const START_POLLS = 200;
/** A run this long keeps a tape going: a loader stops to store what it read. */
const KEEP_POLLS = 8;
/** T-states without one before the tape is held: a second. */
const IDLE_T = 3_579_545;

export class Sg1000Cassette {
  readonly deck: TapeDeck;
  readonly recorder = new PulseRecorder();
  /** A user stop or pause holds the tape against the loader. */
  userOverride = false;
  /** Running flat out while a program reads the tape. */
  turboActive = false;
  /** The detector released the tape, so it may hold it again. */
  private released = false;
  /** Clock the deck has been advanced to. */
  private deckT = 0;
  private lastPollT = 0;
  private polls = 0;
  private lastBusyT = -IDLE_T;

  constructor(clockHz: number) {
    this.deck = new TapeDeck(clockHz);
  }

  /** The tape is moving under the head. */
  get running(): boolean { return this.deck.playing && !this.deck.paused; }

  /** Port B bit 7 at clock `t`: low with no signal. */
  read(t: number): number {
    this.polls = t - this.lastPollT <= POLL_GAP_T ? this.polls + 1 : 1;
    this.lastPollT = t;
    if (this.polls >= KEEP_POLLS) this.lastBusyT = t;
    if (this.polls >= START_POLLS && !this.running) this.release(t);
    this.advanceTo(t);
    return this.running ? this.deck.earBit & 1 : 0;
  }

  /** Port A was read or a row chosen: that is a keyboard scan. */
  keyboardScanned(): void { this.polls = 0; }

  /** Port C bit 4 was driven to `level` at clock `t`. */
  write(level: number, t: number): void { this.recorder.observe(level, t); }

  private release(t: number): void {
    const deck = this.deck;
    if (this.userOverride || !deck.loaded || deck.finished) return;
    deck.paused = false;
    if (!deck.playing) deck.startPlayback();
    this.released = true;
    this.deckT = t;
  }

  advanceTo(t: number): void {
    const delta = t - this.deckT;
    this.deckT = t;
    if (delta > 0 && this.running) this.deck.advance(delta);
  }

  /** Once a frame: hold a tape nobody reads, and run flat out while one is read. */
  frameTick(t: number, turboEnabled: boolean): void {
    this.advanceTo(t);
    const busy = t - this.lastBusyT < IDLE_T;
    if (this.released && !busy) {
      this.released = false;
      this.deck.paused = true;
    }
    this.turboActive = turboEnabled && busy && this.running;
  }

  /** The user worked the transport: the tape is theirs from here. */
  rebase(t: number): void {
    this.deckT = t;
    this.released = false;
  }

  /** Power on. The tape stays where it is, as it would in a real recorder. */
  reset(t: number): void {
    this.recorder.reset();
    this.polls = 0;
    this.lastPollT = t;
    this.lastBusyT = t - IDLE_T;
    this.deckT = t;
    this.turboActive = false;
    if (this.released) {
      this.released = false;
      this.deck.paused = true;
    }
  }

  /** Where the detector has got to; the deck and the recording are saved apart. */
  saveState(w: StateWriter): void {
    w.bool(this.userOverride);
    w.bool(this.released);
    w.f64(this.deckT);
    w.f64(this.lastPollT);
    w.u32(this.polls);
    w.f64(this.lastBusyT);
  }

  loadState(r: StateReader): void {
    this.userOverride = r.bool();
    this.released = r.bool();
    this.deckT = r.f64();
    this.lastPollT = r.f64();
    this.polls = r.u32();
    this.lastBusyT = r.f64();
    this.turboActive = false;
  }
}
