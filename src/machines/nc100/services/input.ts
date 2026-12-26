/**
 * Nc100InputService — host keys onto the 64-key matrix. No mouse and no
 * joystick port.
 */

import type { HostKeyEvent, InputService } from '@/machines/machine.ts';
import type { Nc100Machine } from '../nc100-machine.ts';

export class Nc100InputService implements InputService {
  constructor(private readonly m: Nc100Machine) {}

  keyDown(event: HostKeyEvent): boolean {
    return this.m.keyboard.handleKeyEvent(event.code, true);
  }

  keyUp(event: HostKeyEvent): boolean {
    return this.m.keyboard.handleKeyEvent(event.code, false);
  }

  releaseAll(): void { this.m.keyboard.reset(); }

  readonly mouse = null;
  readonly mice = null;
  readonly joystick = null;
}
