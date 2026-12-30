/**
 * PET-owned UI access to the currently running PET.
 */

import { machine } from '@/shell/context.ts';
import { narrowMachine } from '@/machines/shared/narrow-machine.ts';
import type { PetMachine } from '@/machines/pet/pet-machine.ts';

export function activePet(): PetMachine | null {
  return narrowMachine<PetMachine>(machine, 'pet');
}
