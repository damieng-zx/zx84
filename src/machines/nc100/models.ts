/**
 * Amstrad NC100, NC150 and NC200 model classification.
 *
 * The NC100 and NC150 Notepads and the NC200 Notebook share a design and most of
 * their firmware; what differs is in board.ts. The NC150 was sold only in France
 * and Italy, each with a firmware and a keyboard of its own; its English firmware is
 * ours.
 */

import type { MachineLocale } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';

export type Nc100Model = 'nc100' | 'nc150' | 'nc200';

/** The languages the machines came in, as far as they are emulated, and 'en', the
 *  NC150's English one, which is ours (english-nc150.ts). */
export type NcLanguage = 'uk' | 'en' | 'fr' | 'it';

export function isNc100Model(model: MachineModel): model is Nc100Model {
  return model === 'nc100' || model === 'nc150' || model === 'nc200';
}

/** The language of `model` when `locale` is asked for: English, but for an NC150
 *  asked for in French or Italian. */
export function ncLanguage(model: Nc100Model, locale: MachineLocale = 'uk'): NcLanguage {
  if (model !== 'nc150') return 'uk';
  return locale === 'fr' || locale === 'it' ? locale : 'en';
}
