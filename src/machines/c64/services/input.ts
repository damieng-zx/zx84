/** The C64's input: the choices the Joystick and Mouse panes offer. The rest is
 *  `shared/cbm/input-service.ts`. */

import { Cbm1351InputService } from '@/machines/shared/cbm/input-service.ts';
import type { C64Machine } from '../c64-machine.ts';

/** Joystick type ids (the Joystick pane's choices): which control port. */
export const C64_JOY_PORT2 = 'c64-port2';
export const C64_JOY_PORT1 = 'c64-port1';

/** Mouse type ids (the Mouse pane's choices): a 1351 in a control port. */
export const C64_MOUSE_PORT1 = 'c64-1351-port1';
export const C64_MOUSE_PORT2 = 'c64-1351-port2';

export class C64InputService extends Cbm1351InputService<C64Machine> {
  constructor(m: C64Machine) {
    super(m, [C64_JOY_PORT1, C64_JOY_PORT2], [C64_MOUSE_PORT1, C64_MOUSE_PORT2]);
  }
}
