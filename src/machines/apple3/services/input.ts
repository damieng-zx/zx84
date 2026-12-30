import type { HostKeyEvent, InputService, JoystickInput } from '@/machines/machine.ts';
import type { Apple3Machine } from '../apple3-machine.ts';

export class Apple3InputService implements InputService {
  constructor(private readonly machine: Apple3Machine) {}

  keyDown(event: HostKeyEvent): boolean { return this.machine.keyboard.handleEvent(event, true); }
  keyUp(event: HostKeyEvent): boolean { return this.machine.keyboard.handleEvent(event, false); }

  releaseAll(): void {
    this.machine.keyboard.release();
    this.machine.joysticks.release();
  }

  charDown(char: string): boolean { return this.machine.keyboard.typeChar(char, true); }
  charUp(char: string): void { this.machine.keyboard.typeChar(char, false); }

  readonly joystick: JoystickInput = {
    press: (dir, pressed, _mode, player) => this.machine.joysticks.press(dir, pressed, player),
    analog: (axis, value, player) => this.machine.joysticks.sticks.analog(axis, value, player),
  };

  readonly mouse = null;
  readonly mice = null;
}
