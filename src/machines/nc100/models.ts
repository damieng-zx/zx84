/**
 * Amstrad NC100 model classification.
 *
 * One model for now. The NC150 is the same board with 128K of ROM, so it can
 * follow as a ROM-only variant; the NC200 has a 480x128 LCD and a floppy drive
 * and is a different machine.
 */

import type { MachineModel } from '@/models.ts';

export type Nc100Model = 'nc100';

export function isNc100Model(model: MachineModel): model is Nc100Model {
  return model === 'nc100';
}
