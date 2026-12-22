/**
 * TRS-80-owned UI access to the currently running machine.
 */

import { machine } from '@/shell/context.ts';
import { narrowMachine } from '@/machines/shared/narrow-machine.ts';
import type { Trs80Machine } from '@/machines/trs80/trs80-machine.ts';

export function activeTrs80(): Trs80Machine | null {
  return narrowMachine<Trs80Machine>(machine, 'trs80');
}
