/**
 * Dragon and CoCo cassette interface: a relay, a comparator and the DAC.
 *
 * Motor: PIA 1 CA2 closes the relay. Color BASIC sets it ($A7CA, CRA bit 3
 * with CA2 programmed as an output) before it reads or writes and clears it
 * after ($A7EB). The deck only moves while it is closed, and closing it
 * releases a deck that is waiting with its pause held (a fresh mount), unless
 * the user paused or stopped the tape.
 *
 * Input: the tape signal through a comparator onto PIA 1 PA0, high during the
 * positive half of a cycle (see media/tape/coco-cas.ts). The ROM polls it.
 *
 * Output: CSAVE plays a sine table through the 6-bit DAC (PIA 1 PA2-PA7),
 * whose midpoint is code 32: each bit's cycle starts there and rises. The
 * recorder notes the clock of every rising crossing while the motor runs,
 * which is all the decoder needs.
 *
 * Times are the machine's half-cycle clock (8 master ticks).
 */

import { TapeDeck } from '@/media/tape/tap.ts';

/** Cap on recorded crossings: some 25 minutes of solid ones. */
const MAX_RISES = 4_000_000;
/** The DAC code a CSAVE cycle crosses as it rises. */
const DAC_MIDPOINT = 32;
/** Frames the tape turbo stays engaged after the tape stops, riding out the
 *  relay's clicks between blocks (CLOAD stops the motor after each one). */
const TURBO_COOLDOWN_FRAMES = 25;

export class SamCassette {
  readonly deck: TapeDeck;
  /** A user stop or pause holds the tape against the relay. */
  userOverride = false;
  /** The relay, as PIA 1 CA2 last set it. */
  motor = false;
  /** Clock of every rising midpoint crossing of the DAC written with the
   *  motor running, since the last reset. */
  readonly recorded: number[] = [];
  /** Clock the deck has been advanced to. */
  private deckT = 0;
  private dacHigh = false;
  /** Running flat out while a tape is read ('tape-turbo-load'). */
  turboActive = false;
  private turboCooldown = 0;

  constructor(clockHz: number) {
    this.deck = new TapeDeck(clockHz);
  }

  /** The tape is moving under the head. */
  get running(): boolean {
    return this.motor && this.deck.playing && !this.deck.paused;
  }

  /** The comparator: high during a positive half-cycle. */
  get level(): boolean { return this.running && this.deck.earBit !== 0; }

  /** PIA 1 CA2 moved to `on` at clock `t`. */
  setMotor(on: boolean, t: number): void {
    if (on === this.motor) return;
    this.advanceTo(t);
    this.motor = on;
    const deck = this.deck;
    if (deck.blocks.length === 0) return;
    if (on) {
      if (this.userOverride || deck.position >= deck.blocks.length) return;
      if (!deck.playing) deck.startPlayback();
      deck.paused = false;
      this.deckT = t;
    } else {
      deck.paused = true;
    }
  }

  /** The DAC was written with `code` at clock `t`. */
  dacWritten(code: number, t: number): void {
    const high = code >= DAC_MIDPOINT;
    if (high && !this.dacHigh && this.motor && this.recorded.length < MAX_RISES) this.recorded.push(t);
    this.dacHigh = high;
  }

  /** Move the tape on to clock `t`. */
  advanceTo(t: number): void {
    if (!this.running) { this.deckT = t; return; }
    const delta = t - this.deckT;
    if (delta <= 0) return;
    this.deck.advance(delta);
    this.deckT = t;
  }

  /** Once a frame: engage the tape turbo while the tape moves, and keep it
   *  through short stops. A user pause or stop ends it at once. */
  frameTick(turboEnabled: boolean): void {
    if (turboEnabled && this.running) {
      this.turboActive = true;
      this.turboCooldown = TURBO_COOLDOWN_FRAMES;
    } else if (turboEnabled && this.turboCooldown > 0 && !this.userOverride && this.deck.loaded) {
      if (--this.turboCooldown === 0) this.turboActive = false;
    } else {
      this.turboActive = false;
      this.turboCooldown = 0;
    }
  }

  /** Re-base after the clock was set by a snapshot or a resume. */
  rebase(t: number): void { this.deckT = t; }

  reset(): void {
    this.motor = false;
    this.turboActive = false;
    this.turboCooldown = 0;
    this.recorded.length = 0;
    if (this.deck.blocks.length > 0) this.deck.paused = true;
  }
}
