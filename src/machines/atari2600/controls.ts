/**
 * What people touch: the controllers in the two ports and the switches on the
 * console. None of it does anything by itself. The switches and joysticks are on
 * the 6532's ports and the triggers and paddles on the TIA's pins, for the
 * program to read.
 *
 *   port A   D7-D4 the left joystick's right, left, down and up, D3-D0 the
 *            right one's; with paddles in, D7 and D6 (D3 and D2) are the
 *            triggers of the port's first and second paddle
 *   port B   D7 and D6 right and left difficulty (1 = A), D3 colour (1) or black
 *            and white, D1 SELECT, D0 RESET
 *
 * Everything but the difficulty and TV type is 0 while it is pressed.
 */

import { CLOCKS_PER_LINE } from './constants.ts';
import { NEVER } from './tia.ts';

export type ControllerKind = 'joysticks' | 'paddles';
/** The console's switches: two buttons, then three levers. */
export type ConsoleSwitch = 'reset' | 'select' | 'color' | 'leftA' | 'rightA';

const SWITCH_BITS: Readonly<Record<ConsoleSwitch, number>> = {
  reset: 0x01, select: 0x02, color: 0x08, leftA: 0x40, rightA: 0x80,
};
/** Nothing is connected to D5, D4 and D2. */
const UNUSED_B = 0x34;

const STICK_BITS: Readonly<Record<string, number>> = { up: 0x10, down: 0x20, left: 0x40, right: 0x80 };
/** Where each paddle's trigger is on port A. */
const PADDLE_TRIGGERS: readonly number[] = [0x80, 0x40, 0x08, 0x04];

/**
 * A paddle is a 1 megohm variable resistor charging a capacitor in the console:
 * turned fully left it takes 380 lines or so. Games count while they draw, so they
 * look for less than that: of a dozen measured, from Breakout to Casino, none
 * went past line 240. The host's range is that and no more.
 */
const USED_LINES = 240;
/** How far a held direction turns a paddle in a frame, of a range of 2. */
const TURN_PER_FRAME = 0.04;
/** A gamepad's stick past this is a joystick's switch closed. */
const SWITCH_AT = 0.5;

const clamp = (v: number): number => Math.max(-1, Math.min(1, Number.isFinite(v) ? v : 0));

export class Controls {
  /** What is in the two ports. */
  kind: ControllerKind = 'joysticks';
  /** Held directions of each player's stick, as port A's top four bits. */
  private readonly sticks = [0, 0];
  private readonly analog = [0, 0];
  /** Fire buttons held: bit n is player n's, or paddle n's. */
  private fire = 0;
  /** Each paddle, -1 fully left to 1 fully right of the range games use. */
  readonly paddles = [0, 0, 0, 0];
  private switches = SWITCH_BITS.reset | SWITCH_BITS.select | SWITCH_BITS.color;

  /** `changed` is told whenever a pin may have moved. */
  constructor(private readonly changed: () => void) {}

  setKind(kind: ControllerKind): void {
    if (kind === this.kind) return;
    this.release();
    this.kind = kind;
    this.changed();
  }

  /** A direction or fire button of `player`'s controller. */
  press(dir: string, pressed: boolean, player: number): void {
    if (player !== 0 && player !== 1) return;
    if (dir === 'fire') { this.setFire(player, pressed); return; }
    const bit = STICK_BITS[dir];
    if (bit === undefined) return;
    this.sticks[player] = pressed ? this.sticks[player] | bit : this.sticks[player] & ~bit;
    this.changed();
  }

  setFire(n: number, pressed: boolean): void {
    this.fire = pressed ? this.fire | (1 << n) : this.fire & ~(1 << n);
    this.changed();
  }

  /** A gamepad's stick, -1 (left, up) to 1. It turns the player's paddle, or
   *  closes a joystick's switches. */
  setAxis(axis: 'x' | 'y', value: number, player: number): void {
    if (player !== 0 && player !== 1) return;
    const v = clamp(value);
    if (this.kind === 'paddles') {
      if (axis === 'x') this.paddles[player] = v;
    } else {
      const [low, high] = axis === 'x' ? [STICK_BITS.left, STICK_BITS.right] : [STICK_BITS.up, STICK_BITS.down];
      this.analog[player] = (this.analog[player] & ~(low | high)) | (v < -SWITCH_AT ? low : v > SWITCH_AT ? high : 0);
    }
    this.changed();
  }

  /** Turn paddle `n` by `by`, of a range of 2. */
  turnPaddle(n: number, by: number): void {
    this.paddles[n] = clamp(this.paddles[n] + by);
    this.changed();
  }

  /** Once a frame: a direction held on the keys turns its player's paddle. */
  frame(): void {
    if (this.kind !== 'paddles' || (this.sticks[0] | this.sticks[1]) === 0) return;
    for (let player = 0; player < 2; player++) {
      const held = this.sticks[player];
      const way = ((held & STICK_BITS.right) !== 0 ? 1 : 0) - ((held & STICK_BITS.left) !== 0 ? 1 : 0);
      if (way !== 0) this.turnPaddle(player, way * TURN_PER_FRAME);
    }
  }

  /** Let go of the controllers and the two buttons (the levers stay put). */
  release(): void {
    this.sticks.fill(0);
    this.analog.fill(0);
    this.fire = 0;
    this.switches |= SWITCH_BITS.reset | SWITCH_BITS.select;
    this.changed();
  }

  /** Press or let go of a button, or move a lever to colour or A (`on`). */
  setSwitch(which: ConsoleSwitch, on: boolean): void {
    const bit = SWITCH_BITS[which];
    const high = which === 'reset' || which === 'select' ? !on : on;
    this.switches = high ? this.switches | bit : this.switches & ~bit;
    this.changed();
  }

  /** Whether a button is pressed, or a lever is at colour or A. */
  isOn(which: ConsoleSwitch): boolean {
    const high = (this.switches & SWITCH_BITS[which]) !== 0;
    return which === 'reset' || which === 'select' ? !high : high;
  }

  // ── What the chips see ───────────────────────────────────────────────────

  get portA(): number {
    let low = 0;
    if (this.kind === 'paddles') {
      PADDLE_TRIGGERS.forEach((bit, n) => { if ((this.fire & (1 << n)) !== 0) low |= bit; });
    } else {
      low = (this.sticks[0] | this.analog[0]) | ((this.sticks[1] | this.analog[1]) >> 4);
    }
    return ~low & 0xFF;
  }

  get portB(): number { return this.switches | UNUSED_B; }

  /** The TIA's two trigger pins: paddles leave them alone. */
  get triggers(): number { return this.kind === 'paddles' ? 0 : this.fire & 3; }

  /** Colour clocks for paddle pin `n` to charge. */
  chargeClocks(n: number): number {
    return this.kind === 'paddles' ? ((1 - this.paddles[n]) / 2) * USED_LINES * CLOCKS_PER_LINE : NEVER;
  }
}
