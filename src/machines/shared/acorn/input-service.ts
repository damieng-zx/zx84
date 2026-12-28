/**
 * Input for the BBC Micro and the Electron: the analogue joystick port, and
 * letting go of everything. The keyboards differ (how a host key finds its
 * cell, and what a key press tells the machine), so the keys are the machine's.
 */

import type { HostKeyEvent, InputService, JoystickInput, MouseSink } from '@/machines/machine.ts';

export interface AcornInputMachine {
  readonly keyboard: { reset(): void };
  joystickPress(dir: string, pressed: boolean, player: number): void;
  joystickAnalog(axis: 'x' | 'y', value: number, player: number): void;
  releaseJoysticks(): void;
}

export abstract class AcornInputService<M extends AcornInputMachine> implements InputService {
  constructor(protected readonly machine: M) {}

  abstract keyDown(event: HostKeyEvent): boolean;
  abstract keyUp(event: HostKeyEvent): boolean;
  abstract charDown(char: string): boolean;
  abstract charUp(char: string): void;

  releaseAll(): void {
    this.machine.keyboard.reset();
    this.machine.releaseJoysticks();
  }

  /** Player 1 is ADC channels 0/1 and the first fire button, player 2 channels
   *  2/3 and the second. Keys give full deflection, a gamepad's axes
   *  proportional. The port is fixed, so the interface `mode` is ignored. */
  protected readonly analoguePort: JoystickInput = {
    press: (dir, pressed, _mode, player) => this.machine.joystickPress(dir, pressed, player),
    analog: (axis, value, player) => this.machine.joystickAnalog(axis, value, player),
  };

  get joystick(): JoystickInput | null { return this.analoguePort; }

  readonly mouse: MouseSink | null = null;
}
