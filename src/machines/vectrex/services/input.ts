import type { HostKeyEvent, InputService, JoystickInput, LightSensorInput, MouseSink } from '@/machines/machine.ts';
import { VECTREX_SCREEN_HEIGHT, VECTREX_SCREEN_WIDTH } from '../constants.ts';
import type { VectrexMachine } from '../vectrex-machine.ts';

/**
 * Host keys for controller 1's four buttons (plan §4.3). The sticks and all
 * four buttons of both controllers also come through the joystick path (fire
 * = button 4, fire 2-4 = buttons 3-1): the Joysticks pane's key mappings, its
 * on-screen pad and gamepads.
 */
export const VECTREX_BUTTON_KEYS: readonly string[] = ['KeyA', 'KeyS', 'KeyD', 'KeyF'];

export class VectrexInputService implements InputService {
  constructor(private readonly machine: VectrexMachine) {}

  private button(code: string, down: boolean): boolean {
    const i = VECTREX_BUTTON_KEYS.indexOf(code);
    if (i < 0) return false;
    this.machine.setButton(0, i + 1, down);
    return true;
  }

  keyDown(event: HostKeyEvent): boolean { return this.button(event.code, true); }
  keyUp(event: HostKeyEvent): boolean { return this.button(event.code, false); }

  releaseAll(): void { this.machine.releaseJoysticks(); }

  /** Two fixed controller ports: the interface `mode` is ignored. Keys and
   *  the pad give full deflection, a gamepad's axes proportional. */
  readonly joystick: JoystickInput = {
    press: (dir, pressed, _mode, player) => this.machine.joystickPress(dir, pressed, player),
    analog: (axis, value, player) => this.machine.joystickAnalog(axis, value, player),
  };

  readonly mouse: MouseSink | null = null;

  /** The light pen, which has no switch. */
  readonly lightSensor: LightSensorInput = {
    aim: (point) => this.machine.lightPen.aim(point, VECTREX_SCREEN_HEIGHT / VECTREX_SCREEN_WIDTH),
    trigger: () => {},
  };
}
