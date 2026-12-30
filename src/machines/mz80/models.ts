/**
 * Sharp MZ-80 family model type. One folder holds the family; what differs
 * between models lives in variants.ts.
 */

import type { MachineModel } from '@/models.ts';

/** Sharp MZ-80 models. */
export type Mz80Model = 'mz80k';

/** Type guard: true for any Sharp MZ-80 model. */
export function isMz80Model(m: MachineModel): m is Mz80Model {
  return m === 'mz80k';
}
