/**
 * How the G7400's board puts its two pictures together.
 *
 * Two 8-way selectors each look up one picture's colour in eight bits that a
 * program sets through the 8243 expander:
 *
 *  - ports 4 and 5: the EF9340's colours that are low and dim. A 0 makes the
 *    colour bright and solid: it shows, and the 8245 is told it touched
 *    something, on its CX input;
 *  - ports 6 and 7: the 8245's colours that show in front of the EF9340.
 *
 * Ports 4 and 6 hold colours 4 to 7. The 8245 can only show where the EF9340 has a
 * page at all, so the border is black. A cartridge can lift that rule with pin B,
 * and one made for the G7000 does, which lets it use the whole width.
 *
 * (From the behaviour of MAME's `odyssey2.cpp`, read as a reference.)
 */

import { I8243 } from '@/cores/i8243.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { DOT_SHOWN, type Ef9340 } from './ef9340.ts';
import type { SecondPicture } from './vdc.ts';

export class PictureMixer implements SecondPicture {
  readonly expander = new I8243();
  /** Pin B of the cartridge is high: keep the border black. */
  border = false;
  /** A bit for each colour. */
  dimPage = 0xFF;
  frontVdc = 0xFF;

  constructor(readonly page: Ef9340, readonly lastLine: number) {
    this.expander.onChange = () => this.select();
  }

  reset(now: number): void {
    this.expander.reset();
    this.select();
    this.page.reset(now);
  }

  private select(): void {
    const { expander } = this;
    this.dimPage = (expander.pins(4) << 4) | expander.pins(5);
    this.frontVdc = (expander.pins(6) << 4) | expander.pins(7);
  }

  runTo(now: number): void { this.page.runTo(now); }

  touches(h: number): boolean { return ((this.dimPage >> (this.page.line[h] & 7)) & 1) === 0; }

  mix(dots: Uint8Array, at: number, from: number, to: number): void {
    const { dimPage, frontVdc, border } = this;
    const { line } = this.page;
    for (let h = from; h < to; h++) {
      const back = line[h];
      if ((!border || (back & DOT_SHOWN) !== 0) && ((frontVdc >> (dots[at + h] & 7)) & 1) !== 0) continue;
      const colour = back & 7;
      dots[at + h] = colour | (((dimPage >> colour) & 1) ^ 1) << 3;
    }
  }

  saveState(w: StateWriter): void { this.expander.saveState(w); this.page.saveState(w); }

  loadState(r: StateReader): void {
    this.expander.loadState(r);
    this.select();
    this.page.loadState(r);
  }
}
