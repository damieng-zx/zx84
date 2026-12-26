/**
 * NC100-owned UI access to the currently running Notepad.
 */

import { machine } from '@/shell/context.ts';
import { narrowMachine } from '@/machines/shared/narrow-machine.ts';
import type { Nc100Machine } from '@/machines/nc100/nc100-machine.ts';

export function activeNc100(): Nc100Machine | null {
  return narrowMachine<Nc100Machine>(machine, 'nc100');
}
