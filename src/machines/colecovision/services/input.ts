/**
 * Colecovision InputService — maps host input onto the two hand controllers.
 *
 * The console has no keyboard: host keys drive player 1's controller — the
 * arrow keys are the joystick, Space / Right Ctrl / Z the left fire button,
 * X the right fire button, and the number row (1-9, 0) plus `-` for `*` and
 * `=` for `#` is the keypad. The host's numeric keypad is player 2's, with `*`
 * and `/` (or `.`) for `#`; the rest of player 2's arrives through the shared
 * JoystickInput (gamepads). A captured mouse turns a spinner. Joystick and keypad can be held together — the
 * console's mode select decides which half the game sees.
 */

import type { HostKeyEvent, InputService, JoystickInput, MouseInput, MouseSink } from '@/machines/machine.ts';
import type { KeypadKey } from '@/machines/colecovision/colecovision-input.ts';
import type { ColecovisionMachine } from '@/machines/colecovision/colecovision-machine.ts';

/** Host `event.code` → keypad character, player 1. */
const KEYPAD_CODES: Readonly<Record<string, KeypadKey>> = {
  Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4', Digit5: '5',
  Digit6: '6', Digit7: '7', Digit8: '8', Digit9: '9', Digit0: '0',
  Minus: '*', Equal: '#',
};

/** Host `event.code` → keypad character, player 2. */
const KEYPAD2_CODES: Readonly<Record<string, KeypadKey>> = {
  Numpad1: '1', Numpad2: '2', Numpad3: '3', Numpad4: '4', Numpad5: '5',
  Numpad6: '6', Numpad7: '7', Numpad8: '8', Numpad9: '9', Numpad0: '0',
  NumpadMultiply: '*', NumpadDivide: '#', NumpadDecimal: '#',
};

/** Host `event.code` → the Super Action Controller's speed roller. */
const ROLL_CODES: Readonly<Record<string, 'up' | 'down'>> = { Period: 'up', Comma: 'down' };

/** Mouse travel for one step of a spinner, in pixels. */
const PIXELS_PER_STEP = 2;

/** Host `event.code` → player-1 joystick word. */
const JOY_CODES: Record<string, string> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  ControlRight: 'fire', Space: 'fire', KeyZ: 'fire', KeyX: 'fire2',
};

export class ColecovisionInputService implements InputService {
  constructor(private readonly m: ColecovisionMachine) {}

  /** Gamepad-style joystick ports (two players). */
  readonly joystick: JoystickInput = {
    press: (dir, pressed, _mode, player) => this.m.controllers.setJoystick(dir, pressed, player),
  };

  keyDown(e: HostKeyEvent): boolean {
    return this.apply(e, true);
  }

  keyUp(e: HostKeyEvent): boolean {
    return this.apply(e, false);
  }

  releaseAll(): void {
    this.m.controllers.releaseAll();
  }

  readonly mouse: MouseSink | null = null;

  /** The captured mouse turns the spinner of whatever is plugged in, and its
   *  buttons are player 1's. */
  readonly mice: MouseInput = {
    setMode: () => {},
    motion: (dx, dy) => this.m.controllers.turn(dx / PIXELS_PER_STEP, dy / PIXELS_PER_STEP),
    button: (index, pressed) => {
      if (index < 2) this.m.controllers.setJoystick(index === 0 ? 'fire' : 'fire2', pressed, 0);
    },
  };

  private apply(e: HostKeyEvent, pressed: boolean): boolean {
    const joy = JOY_CODES[e.code];
    if (joy) {
      this.m.controllers.setJoystick(joy, pressed, 0);
      return true;
    }
    const key = KEYPAD_CODES[e.code];
    if (key) {
      this.m.controllers.setKeypad(key, pressed, 0);
      return true;
    }
    const key2 = KEYPAD2_CODES[e.code];
    if (key2) {
      this.m.controllers.setKeypad(key2, pressed, 1);
      return true;
    }
    const roll = ROLL_CODES[e.code];
    if (roll && this.m.controllers.kind === 'super-action') {
      this.m.controllers.setRoll(roll, pressed);
      return true;
    }
    return false;
  }
}
