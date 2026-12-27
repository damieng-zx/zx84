/** The Plus/4's input: the choices the Joystick pane offers. The rest is
 *  `shared/cbm/input-service.ts`; both ports are read through the TED's
 *  keyboard register. */

import { CbmInputService } from '@/machines/shared/cbm/input-service.ts';
import type { Plus4Machine } from '../plus4-machine.ts';

/** The Joystick pane's choices: which control port. */
export const PLUS4_JOY_PORT1 = 'plus4-port1';
export const PLUS4_JOY_PORT2 = 'plus4-port2';

export class Plus4InputService extends CbmInputService<Plus4Machine> {
  constructor(m: Plus4Machine) { super(m, [PLUS4_JOY_PORT1, PLUS4_JOY_PORT2]); }
}
