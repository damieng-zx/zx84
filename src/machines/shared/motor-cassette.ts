/**
 * A cassette recorder whose motor the computer switches.
 *
 * The user presses Play once and leaves it down: the tape then moves whenever
 * the computer's relay is closed. A user pause or stop holds it still until the
 * next Play. What the tape's signal means, and what is recorded, is up to the
 * machine that extends this.
 */

import { TapeDeck } from '@/media/tape/tap.ts';

/** Frames the tape turbo stays engaged after the tape stops, riding out the
 *  relay's clicks between blocks. */
const TURBO_COOLDOWN_FRAMES = 25;

export class MotorCassette {
  readonly deck: TapeDeck;
  /** A user stop or pause holds the tape against the relay. */
  userOverride = false;
  /** The relay, as the machine last set it. */
  motor = false;
  /** Running flat out while a tape is read ('tape-turbo-load'). */
  turboActive = false;
  /** Clock the deck has been advanced to. */
  private deckT = 0;
  private turboCooldown = 0;

  constructor(clockHz: number) {
    this.deck = new TapeDeck(clockHz);
  }

  /** The tape is moving under the head. */
  get running(): boolean {
    return this.motor && this.deck.playing && !this.deck.paused;
  }

  /** The relay moved to `on` at clock `t`. */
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
    if (this.deck.blocks.length > 0) this.deck.paused = true;
  }
}
