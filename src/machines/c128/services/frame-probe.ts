/** The status bar's view of the 128: every Commodore's, and which of its two
 *  screens is on the canvas. */

import type { FrameIndicators } from '@/machines/machine.ts';
import { CbmFrameProbe } from '@/machines/shared/cbm/frame-probe.ts';
import type { C128Machine } from '../c128-machine.ts';

export class C128FrameProbe extends CbmFrameProbe<C128Machine> {
  override sample(out: FrameIndicators): void {
    super.sample(out);
    out.columns = this.m.showing80 ? 80 : 40;
  }
}
