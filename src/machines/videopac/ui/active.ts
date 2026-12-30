/**
 * The running machine as a `VideopacMachine`, or null when another machine is
 * running. Only this machine's own `ui/` modules may use it.
 */

import { machine } from '@/shell/context.ts';
import { narrowMachine } from '@/machines/shared/narrow-machine.ts';
import type { VideopacMachine } from '@/machines/videopac/videopac-machine.ts';

export function activeVideopac(): VideopacMachine | null {
  return narrowMachine<VideopacMachine>(machine, 'videopac');
}
