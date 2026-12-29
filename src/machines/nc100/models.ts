/**
 * Amstrad NC100 and NC200 model classification.
 *
 * The NC100 Notepad and the NC200 Notebook share a design and most of their
 * firmware; what differs is in board.ts. The NC150 is the NC100's board with
 * 128K of ROM more and other languages, and could follow.
 */

import type { MachineModel } from '@/models.ts';

export type Nc100Model = 'nc100' | 'nc200';

export function isNc100Model(model: MachineModel): model is Nc100Model {
  return model === 'nc100' || model === 'nc200';
}
