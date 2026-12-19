/**
 * CoCo-owned UI access to the running Color Computer.
 */

import { machine } from '@/shell/context.ts';
import { narrowMachine } from '@/machines/shared/narrow-machine.ts';
import type { CocoMachine } from '@/machines/coco/coco-machine.ts';

export function activeCoco(): CocoMachine | null {
  return narrowMachine<CocoMachine>(machine, 'coco');
}
