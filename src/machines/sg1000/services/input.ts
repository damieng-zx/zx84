/**
 * SG-1000 / SC-3000 InputService: host keys to the SC-3000's keyboard, or on the
 * console to the first joystick, which is all it has: the arrow keys, Z or Space
 * for the left button and X for the right.
 *
 * The mouse is the pen of Terebi Oekaki's drawing tablet, when that is in the slot.
 *
 * The Pause key is PAUSE on the console and RESET on the computer.
 */

import type { HostKeyEvent, InputService, JoystickInput, MouseInput, MouseSink } from '@/machines/machine.ts';
import { isSc3000 } from '../models.ts';
import type { Sg1000Machine } from '../sg1000-machine.ts';

/** Host `event.code` → the console's first joystick. */
const JOY_CODES: Readonly<Record<string, string>> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  Space: 'fire', KeyZ: 'fire', ControlRight: 'fire', KeyX: 'fire2',
};

const charEvent = (key: string): HostKeyEvent => ({ code: '', key, shift: false, ctrl: false, alt: false });

export class Sg1000InputService implements InputService {
  private readonly computer: boolean;
  /** The host's Pause key is down, so its repeats are not more presses. */
  private pauseDown = false;

  constructor(private readonly m: Sg1000Machine) {
    this.computer = isSc3000(m.model);
    if (this.computer) {
      this.charDown = char => m.keyboard.canType(char) && m.keyboard.handleEvent(charEvent(char), true);
      this.charUp = char => { m.keyboard.handleEvent(charEvent(char), false); };
    }
  }

  /** Two joysticks of two buttons. */
  readonly joystick: JoystickInput = {
    press: (dir, pressed, _mode, player) => this.m.keyboard.setJoystick(dir, pressed, player),
  };

  /** Present on the computer alone: the console has nothing to type on. */
  readonly charDown?: (char: string) => boolean;
  readonly charUp?: (char: string) => void;

  keyDown(e: HostKeyEvent): boolean { return this.key(e, true); }
  keyUp(e: HostKeyEvent): boolean { return this.key(e, false); }

  releaseAll(): void {
    this.pauseDown = false;
    this.m.keyboard.reset();
  }

  readonly mouse: MouseSink | null = null;

  /** The pen moves a pixel for each two of the host's, the usual size of the
   *  picture. Letting go of the mouse lifts it. */
  readonly mice: MouseInput = {
    setMode: () => this.m.memory.tablet?.press(false),
    motion: (dx, dy) => {
      const pen = this.m.memory.tablet;
      pen?.moveTo(pen.x + dx / 2, pen.y + dy / 2);
    },
    button: (index, pressed) => { if (index === 0) this.m.memory.tablet?.press(pressed); },
  };

  private key(e: HostKeyEvent, pressed: boolean): boolean {
    if (e.code === 'Pause') {
      if (pressed && !this.pauseDown) this.m.pressPause();
      this.pauseDown = pressed;
      return true;
    }
    if (this.computer) return this.m.keyboard.handleEvent(e, pressed);
    const joy = JOY_CODES[e.code];
    if (!joy) return false;
    this.m.keyboard.setJoystick(joy, pressed, 0);
    return true;
  }
}
