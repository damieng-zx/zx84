/**
 * Nc100InputService — host keys onto the 64-key matrix. No mouse and no
 * joystick port.
 */

import type { HostKeyEvent, InputService } from '@/machines/machine.ts';
import type { Nc100Machine } from '../nc100-machine.ts';

export class Nc100InputService implements InputService {
  constructor(private readonly m: Nc100Machine) {}

  /** The Notepad switches itself off after five idle minutes, and its On/Off
   *  button is not in the key matrix, so any of its keys wakes it here. */
  keyDown(event: HostKeyEvent): boolean {
    const mine = this.m.keyboard.handleEvent(event, true);
    if (mine && this.m.asic.poweredOff) this.m.pressPower();
    return mine;
  }

  keyUp(event: HostKeyEvent): boolean { return this.m.keyboard.handleEvent(event, false); }

  releaseAll(): void { this.m.keyboard.reset(); }

  charDown(char: string): boolean { return this.m.keyboard.charDown(char); }
  charUp(char: string): void { this.m.keyboard.charUp(char); }

  readonly mouse = null;
  readonly mice = null;
  readonly joystick = null;
}
