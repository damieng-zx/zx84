/**
 * The mice of the BBC range: the AMX mouse on the user port, and Acorn's own on the
 * Master Compact's joystick port. Neither has a chip: each axis is a slotted wheel
 * seen by two sensors, a quarter of a slot apart, so the order their lines change in
 * says which way it turns. Both are on the User VIA, and differ only in their pins:
 *
 *              X          Y          left  middle  right (low while held)
 *   AMX        CB1, PB0   CB2, PB2   PB5   PB6     PB7
 *   Compact    CB1, PB3   CB2, PB4   PB0   PB1     PB2
 *
 * The program takes an interrupt as CB1 or CB2 falls, and finds the axis's other
 * line high for right or up. The AMX support ROM reads the first set; the driver on
 * the Compact's Welcome disc knows both, and takes the second on seeing PB3 or PB4
 * low.
 *
 * The host's movement comes all at once, so it is paid out a slot at a time, one
 * axis after the other. A slot is held while the program has yet to answer its
 * interrupt: a real mouse would not wait, but the wait here is only for the pace
 * that was made up.
 */

import { VIA_IFR_CB1, VIA_IFR_CB2, type M6522 } from '@/cores/m6522.ts';

/** CPU cycles each quarter of a slot lasts: time to answer and read the port. */
const QUARTER = 200;
/** The longest a slot waits, 8 ms: the Welcome desktop takes up to 5 while it redraws
 *  its pointer. No answer by then means nobody is listening, and the movement is
 *  lost as it would be from the real thing. */
const PATIENCE = 16_000;
/** The most slots owed on an axis, so that the pointer stops soon after the hand. */
const MAX_OWED = 60;

/** The two lines at each quarter of a slot, turning right or up. It rests at the
 *  first, with both high as if nothing were plugged in. */
const QUARTERS = [
  { step: true, dir: true },
  { step: false, dir: true },
  { step: false, dir: false },
  { step: true, dir: false },
] as const;

interface Axis {
  /** Slots still to turn: positive is right or up. */
  owed: number;
  quarter: number;
  /** Which way the slot in progress is turning; 0 at rest. */
  turning: number;
  readonly dirBit: number;
  readonly flag: number;
  readonly setStep: (level: boolean) => void;
}

/** The port B bits a mouse uses. */
export interface MouseWiring {
  readonly xDirection: number;
  readonly yDirection: number;
  /** Left, middle, right. */
  readonly buttons: readonly [number, number, number];
}

export const AMX_WIRING: MouseWiring = { xDirection: 0x01, yDirection: 0x04, buttons: [0x20, 0x40, 0x80] };
export const COMPACT_WIRING: MouseWiring = { xDirection: 0x08, yDirection: 0x10, buttons: [0x01, 0x02, 0x04] };

export class BbcMouse {
  /** What it does to port B: 1 where it leaves the line high. */
  pins = 0xFF;
  /** Slots turned this frame, for the MOUSE light. */
  turned = 0;

  private readonly x: Axis;
  private readonly y: Axis;
  private current: Axis;
  private nextAt = 0;
  private waitingSince = -1;

  /** `onPins` runs when `pins` changes. */
  constructor(private readonly via: M6522, private readonly wiring: MouseWiring, private readonly onPins: () => void) {
    this.x = { owed: 0, quarter: 0, turning: 0, dirBit: wiring.xDirection, flag: VIA_IFR_CB1, setStep: l => via.setCB1(l) };
    this.y = { owed: 0, quarter: 0, turning: 0, dirBit: wiring.yDirection, flag: VIA_IFR_CB2, setStep: l => via.setCB2(l) };
    this.current = this.x;
  }

  /** There is a wheel to turn, so `tick` is wanted. */
  get moving(): boolean {
    return this.current.turning !== 0 || this.x.owed !== 0 || this.y.owed !== 0;
  }

  /** Host movement: `dx` to the right, `dy` down the screen. */
  move(dx: number, dy: number): void {
    const add = (axis: Axis, by: number): void => {
      axis.owed = Math.max(-MAX_OWED, Math.min(MAX_OWED, axis.owed + Math.trunc(by)));
    };
    add(this.x, dx);
    add(this.y, -dy);
  }

  button(index: number, down: boolean): void {
    const bit = this.wiring.buttons[index] ?? 0;
    this.setPins(down ? this.pins & ~bit : this.pins | bit);
  }

  /** Let go of the buttons and forget movement still owed; a slot in progress is
   *  finished, as the wheel does not jump. */
  release(): void {
    this.x.owed = this.y.owed = 0;
    const [left, middle, right] = this.wiring.buttons;
    this.setPins(this.pins | left | middle | right);
  }

  /** Put the wheels at rest and the lines where that has them. */
  reset(): void {
    this.release();
    for (const axis of [this.x, this.y]) { axis.quarter = axis.turning = 0; axis.setStep(true); }
    this.setPins(0xFF);
    this.nextAt = 0;
    this.waitingSince = -1;
  }

  /** Turn as far as is due by CPU cycle `now`. */
  tick(now: number): void {
    // A clock that went back (a snapshot) must not leave the wheel stuck.
    if (now < this.nextAt && this.nextAt - now <= QUARTER) return;
    if ((this.via.ifr & this.current.flag) !== 0) {
      if (this.waitingSince < 0 || now < this.waitingSince) this.waitingSince = now;
      if (now - this.waitingSince < PATIENCE) { this.nextAt = now + QUARTER; return; }
      this.x.owed = this.y.owed = 0;
    }
    this.waitingSince = -1;
    this.nextAt = now + QUARTER;

    if (this.current.turning === 0) {
      // The axes take turns while both are owed.
      const other = this.current === this.x ? this.y : this.x;
      if (other.owed !== 0) this.current = other;
      if (this.current.owed === 0) return;
      this.current.turning = Math.sign(this.current.owed);
      this.current.owed -= this.current.turning;
      this.turned++;
    }
    const axis = this.current;
    axis.quarter = (axis.quarter + axis.turning) & 3;
    const { step, dir } = QUARTERS[axis.quarter]!;
    this.setPins(dir ? this.pins | axis.dirBit : this.pins & ~axis.dirBit);
    axis.setStep(step);
    if (axis.quarter === 0) axis.turning = 0;
  }

  private setPins(pins: number): void {
    if (pins === this.pins) return;
    this.pins = pins;
    this.onPins();
  }
}
