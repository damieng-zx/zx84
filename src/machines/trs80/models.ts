/**
 * TRS-80 family model type and classification helpers.
 *
 * Tandy's Z80 TRS-80s (not the 6809 Color Computer): the Model I with Level II
 * BASIC and the Model III. One folder holds both; what differs lives in
 * variants.ts.
 */

import type { MachineModel } from '@/models.ts';

/** TRS-80 models. */
export type Trs80Model = 'trs80m1' | 'trs80m3';

/** Type guard: true for any TRS-80 model. */
export function isTrs80Model(m: MachineModel): m is Trs80Model {
  return m === 'trs80m1' || m === 'trs80m3';
}

/** The Model III. */
export function isTrs80M3(m: MachineModel): boolean {
  return m === 'trs80m3';
}
