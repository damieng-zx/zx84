/**
 * ColecovisionControllers — the two hand controllers.
 *
 * Each controller is a 12-key keypad (0-9, *, #), an 8-way joystick and two
 * fire buttons. Its lines are split between two common pins, and the console
 * drives exactly one of them at a time:
 *
 *   write 0x80-0x9F → keypad mode (keypad common active)
 *   write 0xC0-0xDF → joystick mode (joystick common active)
 *
 * The value written is ignored — the port range alone selects the mode, for
 * both controllers at once. Reads of 0xE0-0xFF return one controller, chosen
 * by A1: clear (0xFC) = player 1, set (0xFF) = player 2. Lines are active LOW
 * on a 0x7F idle byte (bit 7 carries the Super Action spinner, absent here):
 *
 *   joystick mode: bit 0 up, bit 1 right, bit 2 down, bit 3 left,
 *                  bit 6 left fire
 *   keypad mode:   bits 0-3 a 4-bit key code (0xF = no key),
 *                  bit 6 right fire
 *
 * Key codes and bit layout follow MAME's coleco_hand_controller_device.
 * Two keys held together AND their codes, as the diode matrix does.
 */

interface PadState {
  up: boolean; down: boolean; left: boolean; right: boolean;
  /** Left fire (joystick common). */
  fire: boolean;
  /** Right fire (keypad common). */
  fire2: boolean;
  /** Held keypad keys by name. */
  keys: Set<KeypadKey>;
}

const newPad = (): PadState => ({
  up: false, down: false, left: false, right: false, fire: false, fire2: false,
  keys: new Set(),
});

/** The keypad's keys by their legends. */
export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '*' | '#';

/** Keypad key → 4-bit code on bits 0-3 (active low; 0xF = no key). */
const KEYPAD_CODES: Readonly<Record<KeypadKey, number>> = {
  '0': 0x0A, '1': 0x0D, '2': 0x07, '3': 0x0C, '4': 0x02,
  '5': 0x03, '6': 0x0E, '7': 0x05, '8': 0x01, '9': 0x0B,
  '*': 0x09, '#': 0x06,
};

/** Idle controller byte: every line pulled up, bit 7 (spinner) low. */
const IDLE = 0x7F;

export class ColecovisionControllers {
  private readonly pads: [PadState, PadState] = [newPad(), newPad()];

  /** True after a 0xC0-0xDF write (joystick common), false after 0x80-0x9F
   *  (keypad common). Power-on state is keypad mode. */
  private _joystickMode = false;
  get joystickMode(): boolean { return this._joystickMode; }

  /** Mode-select write: `joystick` for 0xC0-0xDF, keypad for 0x80-0x9F. */
  setMode(joystick: boolean): void { this._joystickMode = joystick; }

  /** Controller port read for one player (0/1). */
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
    return v;
  }

  /** Set a joystick direction or fire button for a player (0/1). `dir` uses
   *  the shared joystick vocabulary: up/down/left/right/fire/fire2. */
  setJoystick(dir: string, pressed: boolean, player = 0): void {
    const p = this.pads[player & 1];
    switch (dir) {
      case 'up': p.up = pressed; break;
      case 'down': p.down = pressed; break;
      case 'left': p.left = pressed; break;
      case 'right': p.right = pressed; break;
      case 'fire': case 'fire1': p.fire = pressed; break;
      case 'fire2': p.fire2 = pressed; break;
    }
  }

  /** Press/release one keypad key ('0'-'9', '*', '#') for a player (0/1). */
  setKeypad(key: KeypadKey, pressed: boolean, player = 0): void {
    const keys = this.pads[player & 1].keys;
    if (pressed) keys.add(key); else keys.delete(key);
  }

  /** The keypad keys a player is holding, for the on-screen keypad. */
  heldKeys(player: number): readonly KeypadKey[] { return [...this.pads[player & 1].keys]; }

  /** True if any controller input of any kind is currently active. */
  get active(): boolean {
    return this.pads.some(p =>
      p.up || p.down || p.left || p.right || p.fire || p.fire2 || p.keys.size > 0);
  }

  /** Let go of everything. Which half is selected is the game's business. */
  releaseAll(): void {
    this.pads[0] = newPad();
    this.pads[1] = newPad();
  }

  reset(): void {
    this.releaseAll();
    this._joystickMode = false;
  }
}
