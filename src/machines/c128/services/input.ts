/** The C128's input: the choices the Joystick and Mouse panes offer. The rest is
 *  `shared/cbm/input-service.ts`. */

import { Cbm1351InputService } from '@/machines/shared/cbm/input-service.ts';
import type { C128Machine } from '../c128-machine.ts';

/** Joystick type ids (the Joystick pane's choices): which control port. */
export const C128_JOY_PORT2 = 'c128-port2';
export const C128_JOY_PORT1 = 'c128-port1';

/** Mouse type ids (the Mouse pane's choices): a 1351 in a control port. */
export const C128_MOUSE_PORT1 = 'c128-1351-port1';
export const C128_MOUSE_PORT2 = 'c128-1351-port2';

export class C128InputService extends Cbm1351InputService<C128Machine> {
  constructor(m: C128Machine) {
    super(m, [C128_JOY_PORT1, C128_JOY_PORT2], [C128_MOUSE_PORT1, C128_MOUSE_PORT2]);
  }
}
