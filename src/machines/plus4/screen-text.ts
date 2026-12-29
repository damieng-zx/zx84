/** The Plus/4's text screen as text (see `shared/cbm/screen-text.ts`). Only the
 *  character modes have text: the two bitmap modes have none. */

import { cbmScreenChar, cbmTextRows } from '@/machines/shared/cbm/screen-text.ts';
import type { Plus4Memory } from './memory.ts';
import type { Ted } from './ted.ts';

export function plus4ScreenText(mem: Plus4Memory, ted: Ted): string {
  if (ted.bitmapMode || ted.illegalMode) return '';
  const screen = ted.screenAddress;
  // The set the TED fetches through.
  const lower = (ted.charAddress & 0x0C00) !== 0;
  return cbmTextRows(40, 25, (i) => cbmScreenChar(mem.readByte((screen + i) & 0xFFFF), lower));
}
