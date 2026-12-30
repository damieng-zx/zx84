import type { HostKeyEvent, InputService, JoystickInput } from '@/machines/machine.ts';
import type { Ti99Keyboard } from '../ti99-keyboard.ts';

export class Ti99InputService implements InputService {
  /** `onKey` is told when the user types something. */
  constructor(private readonly keyboard: Ti99Keyboard, private readonly onKey: () => void) {}

  keyDown(event: HostKeyEvent): boolean { this.onKey(); return this.keyboard.keyDown(event); }
  keyUp(event: HostKeyEvent): boolean { return this.keyboard.keyUp(event); }
  releaseAll(): void { this.keyboard.releaseAll(); }
  charDown(char: string): boolean { this.onKey(); return this.keyboard.charDown(char); }
  charUp(char: string): void { this.keyboard.charUp(char); }

  readonly mouse = null;
  /** Two sticks on one socket: the interface `mode` is ignored. */
  readonly joystick: JoystickInput = {
    press: (dir, pressed, _mode, player, source) => this.keyboard.joysticks.press(dir, pressed, player, source),
  };
}
