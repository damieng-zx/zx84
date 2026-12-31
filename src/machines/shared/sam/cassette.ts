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

import { MotorCassette } from '@/machines/shared/motor-cassette.ts';

/** Cap on recorded crossings: some 25 minutes of solid ones. */
const MAX_RISES = 4_000_000;
/** The DAC code a CSAVE cycle crosses as it rises. */
const DAC_MIDPOINT = 32;

export class SamCassette extends MotorCassette {
  /** Clock of every rising midpoint crossing of the DAC written with the
   *  motor running, since the last reset. */
  readonly recorded: number[] = [];
  private dacHigh = false;

  /** The comparator: high during a positive half-cycle. */
  get level(): boolean { return this.running && this.deck.earBit !== 0; }

  /** The DAC was written with `code` at clock `t`. */
  dacWritten(code: number, t: number): void {
    const high = code >= DAC_MIDPOINT;
    if (high && !this.dacHigh && this.motor && this.recorded.length < MAX_RISES) this.recorded.push(t);
    this.dacHigh = high;
  }

  override reset(): void {
    super.reset();
    this.recorded.length = 0;
  }
}
