/**
 * TRS-80 family model type and classification helpers.
 *
 * Tandy's Z80 TRS-80s (not the 6809 Color Computer). Only the Model I with
 * Level II BASIC exists so far; the Model III joins as a second model of this
 * folder (docs/plans/trs-80.md, phase 3).
 */

import type { MachineModel } from '@/models.ts';

/** TRS-80 models. */
export type Trs80Model = 'trs80m1';

/** Type guard: true for any TRS-80 model. */
export function isTrs80Model(m: MachineModel): m is Trs80Model {
  return m === 'trs80m1';
}
