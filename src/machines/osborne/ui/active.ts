/** Osborne-owned UI access to the currently running machine. */

import { machine } from '@/shell/context.ts';
import { narrowMachine } from '@/machines/shared/narrow-machine.ts';
import type { OsborneMachine } from '@/machines/osborne/osborne-machine.ts';

export function activeOsborne(): OsborneMachine | null {
  return narrowMachine<OsborneMachine>(machine, 'osborne');
}
