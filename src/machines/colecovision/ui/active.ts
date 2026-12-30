/**
 * Colecovision-owned UI access to the currently running console.
 */

import { machine } from '@/shell/context.ts';
import { narrowMachine } from '@/machines/shared/narrow-machine.ts';
import type { ColecovisionMachine } from '@/machines/colecovision/colecovision-machine.ts';

export function activeColecovision(): ColecovisionMachine | null {
  return narrowMachine<ColecovisionMachine>(machine, 'colecovision');
}
