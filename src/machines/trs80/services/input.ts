/**
 * TRS-80 InputService — host keys and typed characters onto the keyboard
 * matrix (see keyboard.ts). No joystick or mouse hardware.
 */

import type { HostKeyEvent, InputService, MouseSink } from '@/machines/machine.ts';
import type { Trs80Machine } from '../trs80-machine.ts';

export class Trs80InputService implements InputService {
  constructor(private readonly m: Trs80Machine) {}

  keyDown(e: HostKeyEvent): boolean { return this.m.keyboard.handleEvent(e, true); }
  keyUp(e: HostKeyEvent): boolean { return this.m.keyboard.handleEvent(e, false); }
  releaseAll(): void { this.m.keyboard.reset(); }

  charDown(char: string): boolean { return this.m.keyboard.charDown(char); }
  charUp(char: string): void { this.m.keyboard.charUp(char); }

  readonly mouse: MouseSink | null = null;
}
