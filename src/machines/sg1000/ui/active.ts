/**
 * SG-1000 / SC-3000-owned UI access to the currently running machine.
 */

import { machine } from '@/shell/context.ts';
import { narrowMachine } from '@/machines/shared/narrow-machine.ts';
import type { Sg1000Machine } from '../sg1000-machine.ts';

export function activeSg1000(): Sg1000Machine | null {
  return narrowMachine<Sg1000Machine>(machine, 'sg1000');
}
