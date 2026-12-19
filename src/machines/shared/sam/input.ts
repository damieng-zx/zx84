import type { HostKeyEvent, InputService, JoystickInput, MouseSink } from '@/machines/machine.ts';
import type { SamMachine } from './sam-machine.ts';
import type { SamMemory } from './memory.ts';

export class SamInputService implements InputService {
  constructor(private readonly machine: SamMachine<SamMemory>) {}

  keyDown(event: HostKeyEvent): boolean {
    this.machine.cancelPaste();
    return this.machine.keyboard.handleEvent(event, true);
  }

  keyUp(event: HostKeyEvent): boolean {
    return this.machine.keyboard.handleEvent(event, false);
  }

  /** The board's own symbol map: each character presses its key with the
   *  SHIFT state that character needs. */
  charDown(char: string): boolean {
    this.machine.cancelPaste();
    return this.machine.keyboard.pressChar(char);
  }

  charUp(): void {
    this.machine.keyboard.releaseAll();
  }

  releaseAll(): void {
    this.machine.cancelPaste();
    this.machine.keyboard.releaseAll();
    this.machine.releaseJoysticks();
  }

  /** Two fixed analogue joystick ports: player 0 is the right joystick, 1 the
   *  left. Keys and the pad give full deflection, a gamepad's axes
   *  proportional. The interface `mode` is ignored. */
  readonly joystick: JoystickInput = {
    press: (dir, pressed, _mode, player) => this.machine.joystickPress(dir, pressed, player),
    analog: (axis, value, player) => this.machine.joystickAnalog(axis, value, player),
  };

  readonly mouse: MouseSink | null = null;
}
