/** zx84's native Apple III snapshot (`.a3state`): the shared container (see
 *  machines/shared/native-state.ts) around `Apple3Machine.saveState`'s sections. */

import type { NativeStateSpec } from '@/machines/shared/native-state.ts';
import { apple3ModelInfo, isApple3Model } from '../models.ts';

export const APPLE3_STATE_SPEC: NativeStateSpec = {
  magic: 'ZXA3',
  version: 1,
  ext: '.a3state',
  machineName: 'Apple III',
  modelName: (model) => (isApple3Model(model) ? apple3ModelInfo(model).label : null),
  // 512K of RAM and four disks with their bit tracks, generously.
  maxBody: 64 << 20,
};
