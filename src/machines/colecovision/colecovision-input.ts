/**
 * ColecovisionControllers — the two controller ports and what is plugged in.
 *
 * A hand controller is a 12-key keypad (0-9, *, #), an 8-way joystick and two
 * fire buttons. Its lines are split between two common pins, and the console
 * drives exactly one of them at a time:
 *
 *   write 0x80-0x9F → keypad mode (keypad common active)
 *   write 0xC0-0xDF → joystick mode (joystick common active)
 *
 * The value written is ignored — the port range alone selects the mode, for
 * both controllers at once. Reads of 0xE0-0xFF return one controller, chosen
 * by A1: clear (0xFC) = player 1, set (0xFF) = player 2. Lines are active LOW
 * on a 0x7F idle byte:
 *
 *   joystick mode: bit 0 up, bit 1 right, bit 2 down, bit 3 left,
 *                  bit 6 left fire
 *   keypad mode:   bits 0-3 a 4-bit key code (0xF = no key),
 *                  bit 6 right fire
 *   either mode:   bit 4 spinner moved, bit 5 its direction
 *
 * Key codes and bit layout follow MAME's coleco_hand_controller_device. Two
 * keys held together AND their codes, as the diode matrix does; the Super
 * Action Controller's two extra buttons are two more codes on it (Jay Tilton's
 * controller pinout, and the fire 3 and 4 of the ADAM Technical Reference).
 *
 * The Super Action Controller, the roller controller and the steering wheel
 * each have a spinner that interrupts the Z80 (INT) at every step. The BIOS's
 * handler (UPDATE_SPINNER, 0x116A) defines the two bits: with bit 4 low that
 * port's count goes up if bit 5 is high and down if it is low.
 */

interface PadState {
  up: boolean; down: boolean; left: boolean; right: boolean;
  /** Left fire (joystick common). */
  fire: boolean;
  /** Right fire (keypad common). */
  fire2: boolean;
  /** Held keypad keys by name. */
  keys: Set<PadKey>;
}

const newPad = (): PadState => ({
  up: false, down: false, left: false, right: false, fire: false, fire2: false,
  keys: new Set(),
});

/** The keypad's keys by their legends. */
export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '*' | '#';
/** Everything on the keypad's four lines: the keys, and the Super Action
 *  Controller's purple and blue buttons. */
type PadKey = KeypadKey | 'purple' | 'blue';

/** Key → 4-bit code on bits 0-3 (active low; 0xF = no key). */
const KEYPAD_CODES: Readonly<Record<PadKey, number>> = {
  '0': 0x0A, '1': 0x0D, '2': 0x07, '3': 0x0C, '4': 0x02,
  '5': 0x03, '6': 0x0E, '7': 0x05, '8': 0x01, '9': 0x0B,
  '*': 0x09, '#': 0x06, 'purple': 0x08, 'blue': 0x04,
};

/** Idle controller byte: every line pulled up, bit 7 low. */
const IDLE = 0x7F;

/** What is plugged into the two ports. */
export const CONTROLLER_KINDS = ['none', 'hand', 'super-action', 'roller', 'wheel'] as const;
export type ControllerKind = typeof CONTROLLER_KINDS[number];

/** Steps a spinner turns in a field while a key turns it. */
const KEY_TURN = 3;
/** Most steps waiting to be sent, so a spinner stops when the hand does. */
const MAX_PENDING = 48;
/** Scan lines between two steps of a spinner. */
const STEP_GAP = 3;
/** Scan lines a step waits for a program that is not listening. */
const STEP_LIFE = 100;

/** One spinner: the steps still to send, and the one on its lines. */
class Spinner {
  pending = 0;
  /** The step on the lines: +1 counts up, -1 down, 0 none. */
  step = 0;
  /** The CPU has taken this step's interrupt. */
  taken = false;
  private wait = 0;

  add(steps: number): void {
    this.pending = Math.max(-MAX_PENDING, Math.min(MAX_PENDING, this.pending + steps));
  }

  /** The interrupt handler has seen the step. */
  finish(): void { this.step = 0; this.taken = false; this.wait = STEP_GAP; }

  /** One scan line goes by. */
  line(): void {
    if (this.wait > 0) this.wait--;
    if (this.wait > 0) return;
    if (this.step !== 0) this.finish();
    else if (Math.abs(this.pending) >= 1) {
      this.step = Math.sign(this.pending);
      this.pending -= this.step;
      this.wait = STEP_LIFE;
    }
  }

  get idle(): boolean { return this.step === 0 && this.wait === 0 && Math.abs(this.pending) < 1; }

  reset(): void { this.pending = 0; this.step = 0; this.taken = false; this.wait = 0; }
}

export class ColecovisionControllers {
  private readonly pads: [PadState, PadState] = [newPad(), newPad()];
  private readonly spinners: readonly [Spinner, Spinner] = [new Spinner(), new Spinner()];

  private _kind: ControllerKind = 'hand';
  /** Turning by key, in field-long steps: right and down are positive. */
  private readonly held = { left: false, right: false, up: false, down: false };

  /** Level of the spinners' interrupt line. */
  irq = false;

  /** True after a 0xC0-0xDF write (joystick common), false after 0x80-0x9F
   *  (keypad common). Power-on state is keypad mode. */
  private _joystickMode = false;
  get joystickMode(): boolean { return this._joystickMode; }

  get kind(): ControllerKind { return this._kind; }

  /** Plug in another kind of controller. */
  setKind(kind: ControllerKind): void {
    if (kind === this._kind) return;
    this._kind = kind;
    this.releaseAll();
  }

  /** Mode-select write: `joystick` for 0xC0-0xDF, keypad for 0x80-0x9F. */
  setMode(joystick: boolean): void { this._joystickMode = joystick; }

  /** What a controller port reads for one player (0/1). */
  read(player: number): number {
    const p = this.pads[player & 1];
    let v = IDLE;
    if (this._joystickMode) {
      if (p.up) v &= ~0x01;
      if (p.right) v &= ~0x02;
      if (p.down) v &= ~0x04;
      if (p.left) v &= ~0x08;
      if (p.fire) v &= ~0x40;
    } else {
      let code = 0x0F;
      for (const key of p.keys) code &= KEYPAD_CODES[key];
      v = (v & ~0x0F) | code;
      if (p.fire2) v &= ~0x40;
    }
    const { step } = this.spinners[player & 1];
    if (step !== 0) v &= step > 0 ? ~0x10 : ~0x30;
    return v;
  }

  /** The CPU reads a port: a step it was interrupted for has been seen. */
  cpuRead(player: number): number {
    const v = this.read(player);
    const spinner = this.spinners[player & 1];
    if (spinner.taken) spinner.finish();
    return v;
  }

  // ── Spinners ───────────────────────────────────────────────────────────

  /** The CPU took the interrupt. */
  acknowledge(): void {
    for (const s of this.spinners) if (s.step !== 0) s.taken = true;
    this.irq = false;
  }

  /** Turn whatever turns: `dx` to the right and `dy` down, in steps. The
   *  wheel's and the roller's port 1 counts down to the right, the roller's
   *  port 2 up as the ball rolls down. The Super Action Controller has a speed
   *  roller, turned by the up and down movement. */
  turn(dx: number, dy: number): void {
    const [one, two] = this.spinners;
    switch (this._kind) {
      case 'wheel': one.add(-dx); break;
      case 'roller': one.add(-dx); two.add(dy); break;
      case 'super-action': one.add(-dy); break;
    }
  }

  /** Start of a field: a held key turns the spinner a little further. */
  field(): void {
    const { left, right, up, down } = this.held;
    if (left || right || up || down) {
      this.turn(KEY_TURN * (Number(right) - Number(left)), KEY_TURN * (Number(down) - Number(up)));
    }
  }

  /** One scan line goes by. */
  line(): void {
    const [one, two] = this.spinners;
    if (one.idle && two.idle) return;
    one.line();
    two.line();
    this.irq = (one.step !== 0 && !one.taken) || (two.step !== 0 && !two.taken);
  }

  // ── Sticks, buttons and keys ───────────────────────────────────────────

  /** Turn by key: the Super Action Controller's speed roller. */
  setRoll(dir: 'up' | 'down', pressed: boolean): void { this.held[dir] = pressed; }

  /** The port a player's stick and keypad are in. The wheel has port 1, so its
   *  driver's hand controller goes in port 2. */
  private portOf(player: number): number { return this._kind === 'wheel' ? 1 : player & 1; }

  /** Set a joystick direction or fire button for a player (0/1). `dir` uses
   *  the shared joystick vocabulary: up/down/left/right/fire/fire2/…. */
  setJoystick(dir: string, pressed: boolean, player = 0): void {
    if (this._kind === 'none') return;
    const first = (player & 1) === 0;
    // Player 1's left and right are the wheel, and all four roll the ball.
    if (first && (this._kind === 'roller' || (this._kind === 'wheel' && (dir === 'left' || dir === 'right')))
      && (dir === 'left' || dir === 'right' || dir === 'up' || dir === 'down')) {
      this.held[dir] = pressed;
      return;
    }
    // The wheel's pedal is a switch on port 1's left fire line.
    if (first && this._kind === 'wheel' && (dir === 'fire' || dir === 'fire1')) {
      this.pads[0].fire = pressed;
      return;
    }
    const p = this.pads[this.portOf(player)];
    switch (dir) {
      case 'up': p.up = pressed; break;
      case 'down': p.down = pressed; break;
      case 'left': p.left = pressed; break;
      case 'right': p.right = pressed; break;
      case 'fire': case 'fire1': p.fire = pressed; break;
      case 'fire2': p.fire2 = pressed; break;
      case 'fire3': this.setExtra(p, 'purple', pressed); break;
      case 'fire4': this.setExtra(p, 'blue', pressed); break;
    }
  }

  /** The buttons only a Super Action Controller has. */
  private setExtra(p: PadState, key: PadKey, pressed: boolean): void {
    if (this._kind !== 'super-action') return;
    if (pressed) p.keys.add(key); else p.keys.delete(key);
  }

  /** Press/release one keypad key ('0'-'9', '*', '#') for a player (0/1). */
  setKeypad(key: KeypadKey, pressed: boolean, player = 0): void {
    if (this._kind === 'none') return;
    const { keys } = this.pads[this.portOf(player)];
    if (pressed) keys.add(key); else keys.delete(key);
  }

  /** The keypad keys a player is holding, for the on-screen keypad. */
  heldKeys(player: number): readonly KeypadKey[] {
    return [...this.pads[this.portOf(player)].keys].filter((k): k is KeypadKey => k !== 'purple' && k !== 'blue');
  }

  /** True if any controller input of any kind is currently active. */
  get active(): boolean {
    return this.pads.some(p =>
      p.up || p.down || p.left || p.right || p.fire || p.fire2 || p.keys.size > 0)
      || this.spinners.some(s => !s.idle);
  }

  /** Let go of everything. Which half is selected is the game's business. */
  releaseAll(): void {
    this.pads[0] = newPad();
    this.pads[1] = newPad();
    this.held.left = this.held.right = this.held.up = this.held.down = false;
    for (const s of this.spinners) s.reset();
    this.irq = false;
  }

  reset(): void {
    this.releaseAll();
    this._joystickMode = false;
  }
}
