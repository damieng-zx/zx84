/** MZ-80 InputService: host keys and typed characters onto the keyboard
 *  matrix (keyboard.ts). No joystick or mouse hardware. */

import type { HostKeyEvent, InputService, MouseSink } from '@/machines/machine.ts';
import type { Mz80Machine } from '../mz80-machine.ts';

export class Mz80InputService implements InputService {
  constructor(private readonly m: Mz80Machine) {}

  /** A key from the user takes over from an autostart that is typing. */
  keyDown(e: HostKeyEvent): boolean {
    const taken = this.m.keyboard.handleEvent(e, true);
    if (taken) this.m.autostart.userKey();
    return taken;
  }
  keyUp(e: HostKeyEvent): boolean { return this.m.keyboard.handleEvent(e, false); }
  releaseAll(): void { this.m.keyboard.reset(); }

  charDown(char: string): boolean { return this.m.keyboard.charDown(char); }
  charUp(char: string): void { this.m.keyboard.charUp(char); }

  readonly mouse: MouseSink | null = null;
}
