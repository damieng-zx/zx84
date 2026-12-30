import type { HostKeyEvent, InputService, JoystickInput, MouseInput, MouseSink } from '@/machines/machine.ts';
import type { Atari2600Machine } from '../atari2600-machine.ts';
import type { ConsoleSwitch } from '../controls.ts';

/** Host keys for the console's two buttons. The levers are settings. */
export const SWITCH_KEYS: Readonly<Record<string, ConsoleSwitch>> = { Digit1: 'select', Digit2: 'reset' };

/** The mouse mode that puts paddles in the left port. */
export const MOUSE_PADDLES = 'paddles';
/** Mouse travel that turns a paddle across its whole range, in pixels. */
const PIXELS_ACROSS = 400;

export class Atari2600InputService implements InputService {
  constructor(private readonly machine: Atari2600Machine) {}

  private key(code: string, down: boolean): boolean {
    const which = SWITCH_KEYS[code];
    if (which === undefined) return false;
    this.machine.controls.setSwitch(which, down);
    return true;
  }

  keyDown(event: HostKeyEvent): boolean { return this.key(event.code, true); }
  keyUp(event: HostKeyEvent): boolean { return this.key(event.code, false); }
  releaseAll(): void { this.machine.controls.release(); }

  /** Two fixed ports, so the interface `mode` is ignored. */
  readonly joystick: JoystickInput = {
    press: (dir, pressed, _mode, player) => this.machine.controls.press(dir, pressed, player),
    analog: (axis, value, player) => this.machine.controls.setAxis(axis, value, player),
  };

  readonly mouse: MouseSink | null = null;

  /** The mouse turns the left port's two paddles, one each way it moves, and
   *  each button is one's trigger. */
  readonly mice: MouseInput = {
    setMode: (mode) => { this.machine.mousePaddles = mode === MOUSE_PADDLES; },
    motion: (dx, dy) => {
      const { controls } = this.machine;
      if (controls.kind !== 'paddles') return;
      controls.turnPaddle(0, (2 * dx) / PIXELS_ACROSS);
      controls.turnPaddle(1, (2 * dy) / PIXELS_ACROSS);
    },
    button: (index, pressed) => {
      if (index < 2 && this.machine.controls.kind === 'paddles') this.machine.controls.setFire(index, pressed);
    },
  };
}
