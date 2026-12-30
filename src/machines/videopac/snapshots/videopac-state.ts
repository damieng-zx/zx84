/**
 * zx84's native Videopac snapshot (`.o2state`): the shared native container
 * (machines/shared/native-state.ts) under the magic 'ZXVP'. The sections are
 * `VideopacMachine.saveState`'s.
 */

import type { NativeStateSpec } from '@/machines/shared/native-state.ts';
import { isVideopacModel, videopacModelInfo } from '../models.ts';

export const VIDEOPAC_STATE_SPEC: NativeStateSpec = {
  magic: 'ZXVP',
  version: 1,
  ext: '.o2state',
  machineName: 'Videopac',
  modelName: model => (isVideopacModel(model) ? videopacModelInfo(model).label : null),
  // The picture and a cartridge, generously.
  maxBody: 4 << 20,
};
