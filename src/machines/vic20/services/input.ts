/**
 * The VIC-20's input: a joystick on its one control port, and the mouse onto a
 * pair of paddles. The rest is `shared/cbm/input-service.ts`.
 */

import type { MouseInput } from '@/machines/machine.ts';
import { CbmInputService } from '@/machines/shared/cbm/input-service.ts';
import type { Vic20Machine } from '../vic20-machine.ts';

/** The Joystick pane's one choice: the control port. */
export const VIC20_JOY_PORT = 'vic20-port';

/** The Mouse pane's one choice: the host mouse turning a pair of paddles. */
export const VIC20_MOUSE_PADDLES = 'vic20-paddles';

export class Vic20InputService extends CbmInputService<Vic20Machine> {
  /** The captured mouse turns the paddles (left-right is X, up-down Y); its
   *  left button is X's fire button and its right button Y's. */
  override readonly mice: MouseInput = {
    setMode: (mode) => this.m.setPaddles(mode === VIC20_MOUSE_PADDLES),
    motion: (dx, dy, mode) => {
      if (mode === VIC20_MOUSE_PADDLES) this.m.turnPaddles(dx, dy);
    },
    button: (index, pressed, mode) => {
      if (mode !== VIC20_MOUSE_PADDLES) return;
      // The browser numbers the right button 2.
      if (index === 0) this.m.setPaddleButton(0, pressed);
      else if (index === 2) this.m.setPaddleButton(1, pressed);
    },
  };

  constructor(m: Vic20Machine) { super(m, [VIC20_JOY_PORT, VIC20_JOY_PORT]); }

  override releaseAll(): void {
    super.releaseAll();
    this.m.setPaddleButton(0, false);
    this.m.setPaddleButton(1, false);
  }
}
