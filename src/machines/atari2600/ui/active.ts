/** Atari 2600-owned UI access to the running console. */

import { machine } from '@/shell/context.ts';
import { narrowMachine } from '@/machines/shared/narrow-machine.ts';
import type { Atari2600Machine } from '@/machines/atari2600/atari2600-machine.ts';

export function activeAtari2600(): Atari2600Machine | null {
  return narrowMachine<Atari2600Machine>(machine, 'atari2600');
}
