/**
 * Thomson-owned UI access to the running machine.
 */

import { machine } from '@/shell/context.ts';
import { narrowMachine } from '@/machines/shared/narrow-machine.ts';
import type { ThomsonMachine } from '../thomson-machine.ts';

export function activeThomson(): ThomsonMachine | null {
  return narrowMachine<ThomsonMachine>(machine, 'thomson');
}
