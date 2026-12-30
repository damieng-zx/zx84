/**
 * SG-1000 / SC-3000 hardware constants.
 *
 * One 10.738635 MHz crystal feeds the VDP, which divides it by three for the
 * Z80A and the SN76489AN (Charles MacDonald, "Sega SC-3000H hardware notes",
 * measured on a PAL machine). The machines differ in the VDP: a TMS9918A or
 * 9928A drawing 262 lines, or a TMS9929A drawing 313.
 */

import { VDP_WIDTH, VDP_HEIGHT } from '@/cores/tms9918a.ts';
import type { Sg1000Model } from './models.ts';

/** Z80 clock (Hz): the 10.738635 MHz crystal / 3. */
export const SG_CPU_CLOCK = 3_579_545;

/** PSG (SN76489AN) clock (Hz): the same line as the CPU's. */
export const SG_PSG_CLOCK = SG_CPU_CLOCK;

/** T-states an OUT to the PSG is stretched by. The SN76489AN takes about 32 of
 *  its clocks to load a byte and holds READY, wired to the Z80's WAIT, until it
 *  has. It shares the CPU's clock, and an I/O write already gives it two
 *  T-states (T2 and the automatic wait), leaving 30. */
export const SG_PSG_WAITS = 30;

/** CPU T-states per scanline: 342 pixel clocks at crystal / 2. */
export const SG_T_PER_LINE = 228;

/** Active display lines (0..191); the VDP raises its frame flag as the last one ends. */
export const SG_ACTIVE_LINES = 192;

/** Per-region video timing. */
export interface SgTiming {
  /** Scanlines per field. */
  readonly lines: number;
  /** T-states per field. */
  readonly tPerFrame: number;
  /** Field rate (Hz), exact from the CPU clock and field length. */
  readonly frameHz: number;
}

function timing(lines: number): SgTiming {
  const tPerFrame = lines * SG_T_PER_LINE;
  return { lines, tPerFrame, frameHz: SG_CPU_CLOCK / tPerFrame };
}

/** NTSC (TMS9918A/9928A): 262 lines, about 59.92 Hz. */
export const SG_NTSC_TIMING = timing(262);

/** PAL (TMS9929A): 313 lines, about 50.16 Hz. */
export const SG_PAL_TIMING = timing(313);

export function sgTiming(model: Sg1000Model): SgTiming {
  return model === 'sc3000-pal' ? SG_PAL_TIMING : SG_NTSC_TIMING;
}

/** Border around the 256×192 display: the 320×240 (4:3) window the other
 *  TMS9918A machines use. */
export const SG_BORDER_LEFT = (320 - VDP_WIDTH) >> 1;  // 32
export const SG_BORDER_TOP = (240 - VDP_HEIGHT) >> 1;  // 24

/** Output RGBA buffer geometry (active area + border). */
export const SG_SCREEN_WIDTH = VDP_WIDTH + SG_BORDER_LEFT * 2;   // 320
export const SG_SCREEN_HEIGHT = VDP_HEIGHT + SG_BORDER_TOP * 2;  // 240
