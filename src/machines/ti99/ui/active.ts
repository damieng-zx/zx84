/**
 * TI-99/4A-owned UI access to the running console.
 */

import { machine } from '@/shell/context.ts';
import { narrowMachine } from '@/machines/shared/narrow-machine.ts';
import type { Ti99Machine } from '@/machines/ti99/ti99-machine.ts';

export function activeTi99(): Ti99Machine | null {
  return narrowMachine<Ti99Machine>(machine, 'ti99');
}
