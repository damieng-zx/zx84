/** Osborne 1 InputService — host keys and typed characters onto the matrix. */

import type { HostKeyEvent, InputService, MouseSink } from '@/machines/machine.ts';
import type { OsborneMachine } from '../osborne-machine.ts';

export class OsborneInputService implements InputService {
  constructor(private readonly m: OsborneMachine) {}

  keyDown(e: HostKeyEvent): boolean { return this.m.keyboard.handleEvent(e, true); }
  keyUp(e: HostKeyEvent): boolean { return this.m.keyboard.handleEvent(e, false); }
  releaseAll(): void { this.m.keyboard.reset(); }

  charDown(char: string): boolean { return this.m.keyboard.charDown(char); }
  charUp(char: string): void { this.m.keyboard.charUp(char); }

  readonly mouse: MouseSink | null = null;
}
