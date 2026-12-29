/**
 * Atari input service.
 *
 * The keyboard is event-driven: POKEY's scan code and the OS's two translation
 * tables do the work, so the input service only maps host events to scan
 * codes (see `keyboard.ts`). Joysticks are read by the OS through PIA PORTA
 * (directions) and GTIA's TRIG registers (fire buttons).
 *
 * The 5200's sticks are analogue, so a gamepad's axes reach it as they are; its
 * keypad takes the host's digits (see `controllers-5200.ts`).
 */

import type { HostKeyEvent, InputService, JoystickInput } from '@/machines/machine.ts';
import type { AtariMachine } from '../atari-machine.ts';

export class AtariInputService implements InputService {
  readonly mouse = null;
  readonly joystick: JoystickInput;

  constructor(private readonly m: AtariMachine) {
    this.joystick = {
      press: (dir, pressed, _mode, player) => m.pressJoystick(dir, pressed, player),
      // Only offered where it works: having it takes the axes off `press`.
      ...(m.controllers ? {
        analog: (axis: 'x' | 'y', value: number, player: number) => m.analogJoystick(axis, value, player),
      } : {}),
    };
  }

  keyDown(e: HostKeyEvent): boolean { return this.m.keyDown(e); }
  keyUp(e: HostKeyEvent): boolean { return this.m.keyUp(e); }
  releaseAll(): void { this.m.releaseAllKeys(); }
}
