/** The VIC-20's text screen as text, the size its registers say (see
 *  `shared/cbm/screen-text.ts`). */

import { cbmScreenChar, cbmTextRows } from '@/machines/shared/cbm/screen-text.ts';
import type { Vic20Memory } from './memory.ts';
import type { Vic } from './vic.ts';

export function vic20ScreenText(mem: Vic20Memory, vic: Vic): string {
  const regs = vic.regs;
  const screen = vic.screenAddress;
  // The character ROM's second set is at VIC $0800 (CPU $8800).
  const lower = (vic.charAddress & 0x0C00) === 0x0800;
  return cbmTextRows(regs[2] & 0x7F, (regs[3] >> 1) & 0x3F, (i) => cbmScreenChar(mem.vicRead((screen + i) & 0x3FFF), lower));
}
