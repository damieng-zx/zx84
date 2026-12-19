import { machine } from '@/shell/context.ts';
import { narrowMachine } from '@/machines/shared/narrow-machine.ts';
import type { DragonMachine } from '@/machines/dragon/dragon-machine.ts';

export function activeDragon(): DragonMachine | null {
  return narrowMachine<DragonMachine>(machine, 'dragon');
}
