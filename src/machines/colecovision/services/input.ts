/**
 * Colecovision InputService — maps host input onto the two hand controllers.
 *
 * The console has no keyboard: host keys drive player 1's controller — the
 * arrow keys are the joystick, Space / Right Ctrl / Z the left fire button,
 * X the right fire button, and the number row (1-9, 0) plus `-` for `*` and
 * `=` for `#` is the keypad. Player 2 arrives through the shared
 * JoystickInput (gamepads). Joystick and keypad can be held together — the
 * console's mode select decides which half the game sees.
 */

import type { HostKeyEvent, InputService, JoystickInput, MouseSink } from '@/machines/machine.ts';
import type { KeypadKey } from '@/machines/colecovision/colecovision-input.ts';
import type { ColecovisionMachine } from '@/machines/colecovision/colecovision-machine.ts';

/** Host `event.code` → keypad character, player 1. */
const KEYPAD_CODES: Readonly<Record<string, KeypadKey>> = {
  Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4', Digit5: '5',
  Digit6: '6', Digit7: '7', Digit8: '8', Digit9: '9', Digit0: '0',
  Minus: '*', Equal: '#',
};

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
    return false;
  }
}
