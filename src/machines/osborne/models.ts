/** Osborne family model type and classification helper. */

import type { MachineModel } from '@/models.ts';

export type OsborneModel = 'osborne1';

/** Type guard: true for an Osborne 1. */
export function isOsborneModel(m: MachineModel): m is OsborneModel {
  return m === 'osborne1';
}
