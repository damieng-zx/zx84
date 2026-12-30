/**
 * zx84's own Atari 2600 snapshot (`.a26state`): the container is the shared
 * native one (machines/shared/native-state.ts) under the magic 'ZX26'; the
 * sections are `Atari2600Machine.saveState`'s. The cartridge goes in the file,
 * since it is the whole program. The controllers and switches do not: they are
 * the user's.
 */

import type { NativeStateSpec } from '@/machines/shared/native-state.ts';
import { isAtari2600Model } from '../models.ts';

export const ATARI2600_STATE: NativeStateSpec = {
  magic: 'ZX26',
  version: 1,
  ext: '.a26state',
  machineName: 'Atari 2600',
  modelName: (model) => (isAtari2600Model(model) ? 'Atari 2600' : null),
  // The largest cartridge is 64K.
  maxBody: 1 << 20,
};
