/**
 * The Dragon and CoCo analogue circuitry: the 6-bit DAC, the dual 4-channel multiplexer
 * that SEL1 (PIA 0 CA2) and SEL2 (PIA 0 CB2) drive, and the joystick
 * comparator on PIA 0 PA7.
 *
 * One half of the multiplexer picks the TV sound source and the other the
 * joystick axis the comparator sees, both from the same two select lines.
 * Color BASIC 1.2 shows both: SOUND clears SEL1 and SEL2 and plays through the
 * DAC with SNDEN (PIA 1 CB2) set; JOYSTK clears SNDEN, puts the axis number on
 * SEL1 + 2*SEL2 (0 right X, 1 right Y, 2 left X, 3 left Y) and finds the stick
 * by successive approximation, raising the DAC while PA7 reads 1 (stick above
 * the DAC) and lowering it while PA7 reads 0.
 *
 * Sound sources by select value: 0 the DAC, 1 the cassette input, 2 the
 * cartridge's sound line, 3 none. UNVERIFIED: 1-3 come from the CoCo
 * technical reference, not from the ROM (BASIC only uses 0). The single-bit
 * sound (PIA 1 PB1) is summed into the output after the multiplexer and SNDEN
 * (UNVERIFIED: also from the reference).
 *
 * The fire buttons short PIA 0 PA0 (right joystick) and PA1 (left) to ground
 * whatever the keyboard columns are doing.
 */

import { AnalogSticks } from '@/machines/shared/analog-stick.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

/** Joystick players: the right joystick is player 0 (JOYSTK(0)/(1), the one
 *  most games read) and the left one player 1. */
export const SAM_RIGHT_STICK = 0;
export const SAM_LEFT_STICK = 1;

/** The row bit each player's fire button pulls low. */
const FIRE_ROW = [0x01, 0x02] as const;

export class SamAnalog {
  /** The two joysticks' positions, in the host's -1 … +1 terms. */
  readonly sticks = new AnalogSticks(2);
  /** Fire buttons held, by player bit. */
  private fire = 0;

  /** The stick voltage for multiplexer channel `sel` (0-3) in DAC codes,
   *  0 … 64: full left or up is 0, full right or down 64. */
  axisCode(sel: number): number {
    const player = sel < 2 ? SAM_RIGHT_STICK : SAM_LEFT_STICK;
    const v = (sel & 1) === 0 ? this.sticks.x(player) : this.sticks.y(player);
    return (v + 1) * 32;
  }

  /** PA7: high while the selected axis is above the DAC's output. */
  comparator(sel: number, dac: number): boolean {
    return this.axisCode(sel) > dac;
  }

  /** The row bits the fire buttons pull low (PA0 right, PA1 left). */
  get fireRows(): number {
    let rows = 0;
    if (this.fire & 1) rows |= FIRE_ROW[0];
    if (this.fire & 2) rows |= FIRE_ROW[1];
    return rows;
  }

  setFire(player: number, down: boolean): void {
    if (player !== 0 && player !== 1) return;
    const bit = 1 << player;
    this.fire = down ? this.fire | bit : this.fire & ~bit;
  }

  reset(): void {
    this.sticks.reset();
    this.fire = 0;
  }

  saveState(w: StateWriter): void {
    this.sticks.saveState(w);
    w.u8(this.fire);
  }

  loadState(r: StateReader): void {
    this.sticks.loadState(r);
    this.fire = r.u8() & 3;
  }
}

/**
 * The multiplexer's sound output as a signed level (-1 … +1) for the mixer's
 * DAC channel: the source `sel` picks, or silence (0) while SNDEN is low or
 * the source is the unconnected channel. `dac` is the 6-bit code, `cassette`
 * the tape input's level (0 or 1), `cart` the cartridge sound line (-1 … +1).
 */
export function samMuxLevel(sel: number, snden: boolean, dac: number, cassette: number, cart: number): number {
  if (!snden) return 0;
  switch (sel & 3) {
    case 0: return dac / 31.5 - 1;
    case 1: return cassette ? 0.5 : -0.5;
    case 2: return cart;
    default: return 0;
  }
}
