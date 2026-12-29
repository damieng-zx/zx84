/**
 * Amstrad NC100, NC150 and NC200 model classification.
 *
 * The NC100 and NC150 Notepads and the NC200 Notebook share a design and most of
 * their firmware; what differs is in board.ts. The NC150 was sold only in France
 * and Italy, each with a firmware and a keyboard of its own.
 */

import type { MachineLocale } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';

export type Nc100Model = 'nc100' | 'nc150' | 'nc200';

/** The languages the machines came in, as far as they are emulated. */
export type NcLanguage = 'uk' | 'fr' | 'it';

export function isNc100Model(model: MachineModel): model is Nc100Model {
  return model === 'nc100' || model === 'nc150' || model === 'nc200';
}

/** The language of `model` when `locale` is asked for. There was no English NC150:
 *  unless it is to be Italian, it is French. */
export function ncLanguage(model: Nc100Model, locale: MachineLocale = 'uk'): NcLanguage {
  if (model !== 'nc150') return 'uk';
  return locale === 'it' ? 'it' : 'fr';
}
