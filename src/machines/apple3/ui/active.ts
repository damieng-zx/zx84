/** Apple III-owned UI access to the currently running motherboard. */

import type { Apple3Machine } from '@/machines/apple3/apple3-machine.ts';
import { narrowMachine } from '@/machines/shared/narrow-machine.ts';
import { machine } from '@/shell/context.ts';

export function activeApple3(): Apple3Machine | null {
  return narrowMachine<Apple3Machine>(machine, 'apple3');
}
