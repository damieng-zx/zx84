/**
 * The TRS-80 cassette interface: one port, 0xFF, and a relay.
 *
 * Output: port 0xFF bits 1-0 drive the cassette output (01 = positive,
 * 10 = negative, 00 and 11 = rest). The ROM writes each pulse as a positive
 * then a negative swing; games use the same bits as their only sound, played
 * through an amplifier on the cassette lead, so the level feeds the beeper
 * mix too. The recorder notes when each positive swing starts, which is all
 * the 500-baud decoder needs (see media/tape/trs80-cas.ts).
 *
 * Input: a flip-flop, read on port 0xFF bit 7, set by a pulse from the tape
 * and cleared by any OUT to port 0xFF. It sets as the signal swings
 * negative, the second half of a pulse, not as it rises (MAME models it the
 * same way). The deck carries a pulse's positive swing as a high level, so
 * the flip-flop sets on each falling edge. It matters: CLOAD runs NEW between
 * the sync byte and the first header byte, and reaches its bit loop so late
 * that a flip-flop set by the positive swing has the data pulse wiped by the
 * ROM's own clear, and the header misreads.
 *
 * Motor: port 0xFF bit 2 closes the REMOTE relay. The deck only moves while
 * it is closed, and closing it releases a deck that is waiting with its pause
 * held (a fresh mount), unless the user paused or stopped the tape.
 */

import { TapeDeck } from '@/media/tape/tap.ts';

/** Cap on recorded pulses: some 25 minutes of solid 500-baud ones. */
const MAX_PULSES = 1_500_000;

export class Trs80Cassette {
  readonly deck: TapeDeck;
  /** The last byte written to port 0xFF. */
  portOut = 0;
  /** Port 0xFF bit 7. */
  latch = false;
  /** A user stop or pause holds the tape against the relay. */
  userOverride = false;
  /** Start T-state of every positive swing written since the last reset. */
  readonly recorded: number[] = [];
  /** T-state the deck has been advanced to. */
  private deckT = 0;
  private lastEar = 0;

  constructor(cpuClock: number) {
    this.deck = new TapeDeck(cpuClock);
  }

  get motor(): boolean { return (this.portOut & 0x04) !== 0; }
  /** MODESEL, port 0xFF bit 3: 32 characters a line. */
  get wide(): boolean { return (this.portOut & 0x08) !== 0; }

  /** The output as a speaker level: positive 1, rest 0.5, negative 0. */
  get audioLevel(): number {
    const v = this.portOut & 3;
    return v === 1 ? 1 : v === 2 ? 0 : 0.5;
  }

  /** The tape is moving under the head. */
  get running(): boolean {
    return this.motor && this.deck.playing && !this.deck.paused;
  }

  /** OUT to port 0xFF at T-state `t`. */
  write(val: number, t: number): void {
    const prev = this.portOut;
    this.advanceTo(t);
    if ((val & 3) === 1 && (prev & 3) !== 1 && this.recorded.length < MAX_PULSES) this.recorded.push(t);
    this.portOut = val & 0xFF;
    this.latch = false;
    if ((val & 0x04) !== (prev & 0x04)) this.relay((val & 0x04) !== 0, t);
  }

  /** IN from port 0xFF at T-state `t`. */
  read(t: number): number {
    this.advanceTo(t);
    return 0x3F | (this.wide ? 0 : 0x40) | (this.latch ? 0x80 : 0);
  }

  private relay(closed: boolean, t: number): void {
    const deck = this.deck;
    if (deck.blocks.length === 0) return;
    if (closed) {
      if (this.userOverride || deck.position >= deck.blocks.length) return;
      if (!deck.playing) deck.startPlayback();
      deck.paused = false;
      this.deckT = t;
      this.lastEar = deck.earBit;
    } else {
      deck.paused = true;
    }
  }

  /** Move the tape on to T-state `t`, setting the flip-flop on a falling edge. */
  advanceTo(t: number): void {
    if (!this.running) { this.deckT = t; return; }
    const delta = t - this.deckT;
    if (delta <= 0) return;
    this.deck.advance(delta);
    this.deckT = t;
    const ear = this.deck.earBit;
    if (!ear && this.lastEar) this.latch = true;
    this.lastEar = ear;
  }

  /** Re-base after the CPU clock was set by a snapshot. */
  rebase(t: number): void {
    this.deckT = t;
    this.lastEar = this.deck.earBit;
  }

  reset(): void {
    this.portOut = 0;
    this.latch = false;
    this.recorded.length = 0;
    if (this.deck.blocks.length > 0) this.deck.paused = true;
  }
}
