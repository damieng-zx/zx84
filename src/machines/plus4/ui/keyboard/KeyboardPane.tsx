/**
 * The Plus/4's and the 16's keyboards: the shared Commodore keyboard
 * (`shared/ui/cbm-keyboard`) with each machine's own keys, on the running machine.
 */

import { CbmKeyboardPane } from '@/machines/shared/ui/cbm-keyboard/CbmKeyboardPane.tsx';
import { activePlus4 } from '@/machines/plus4/ui/active.ts';
import { isC16Model } from '@/machines/plus4/models.ts';
import { currentModel } from '@/state/machine-state.ts';
import { C16_FACE, PLUS4_FACE } from './layout.ts';

export function KeyboardPane() {
  const c16 = () => isC16Model(currentModel());
  return (
    <CbmKeyboardPane
      active={activePlus4}
      model={c16() ? 'c16' : 'plus4'}
      face={c16() ? C16_FACE : PLUS4_FACE}
      label={c16() ? 'Commodore 16 keyboard' : 'Commodore Plus/4 keyboard'}
    />
  );
}
