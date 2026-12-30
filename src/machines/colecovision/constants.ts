/**
 * Colecovision hardware constants.
 *
 * Both regional consoles run a Z80A at 3.579545 MHz (the 7.15909 MHz crystal
 * / 2) and clock the SN76489AN PSG from the same line. They differ in the VDP:
 * the NTSC console carries a TMS9928A (60 Hz, 262 lines), the PAL console a
 * TMS9929A (50 Hz, 313 lines). Both VDPs share the 256×192 geometry of the
 * MSX/Einstein machines, so the same 320×240 border window applies.
 */

import { VDP_WIDTH, VDP_HEIGHT } from '@/cores/tms9918a.ts';
import type { ColecovisionModel } from './models.ts';

/** Z80 clock (Hz): 7.15909 MHz crystal / 2. */
export const CV_CPU_CLOCK = 3_579_545;

/** PSG (SN76489AN) clock (Hz) — the same line as the CPU clock. */
export const CV_PSG_CLOCK = CV_CPU_CLOCK;

/** The console inserts one WAIT clock in every opcode fetch, as the MSX does. */
export const CV_M1_WAITS = 1;

/** T-states an OUT to the PSG is stretched by. The SN76489AN takes about 32 of
 *  its clocks to load a byte and holds READY, wired to the Z80's WAIT, until it
 *  has. It shares the CPU's clock, and an I/O write already gives it two
 *  T-states (T2 and the automatic wait), leaving 30. */
export const CV_PSG_WAITS = 30;

/** The Super Game Module's ports. */
export const SGM_AY_REGISTER = 0x50;
export const SGM_AY_DATA = 0x51;
export const SGM_AY_READ = 0x52;
/** Bit 0 set: its RAM at 0x2000–0x7FFF. */
export const SGM_RAM_SWITCH = 0x53;
/** Bit 1 clear: its RAM at 0x0000–0x1FFF in place of the BIOS. */
export const SGM_BIOS_SWITCH = 0x7F;
/** Its AY-3-8910's clock (Hz): half the CPU's. */
export const SGM_AY_CLOCK = CV_CPU_CLOCK / 2;

/** CPU T-states per VDP scanline: the TMS99x8 line runs 342 pixel clocks at
 *  10.738635 MHz / 2 (≈15.70 kHz), which is 228 T-states at 3.579545 MHz. */
export const CV_T_PER_LINE = 228;

/** Active display lines (0..191); the VDP raises its frame flag as the last one ends. */
export const CV_ACTIVE_LINES = 192;

/** Per-region video timing. */
export interface CvTiming {
  /** Scanlines per field. */
  readonly lines: number;
  /** T-states per field. */
  readonly tPerFrame: number;
  /** Field rate (Hz) — exact, from the CPU clock and field length. */
  readonly frameHz: number;
}

function timing(lines: number): CvTiming {
  const tPerFrame = lines * CV_T_PER_LINE;
  return { lines, tPerFrame, frameHz: CV_CPU_CLOCK / tPerFrame };
}

/** NTSC (TMS9928A): 262 lines, ≈59.92 Hz. */
export const CV_NTSC_TIMING = timing(262);

/** PAL (TMS9929A): 313 lines, ≈50.16 Hz. */
export const CV_PAL_TIMING = timing(313);

export function cvTiming(model: ColecovisionModel): CvTiming {
  return model === 'colecovision-pal' ? CV_PAL_TIMING : CV_NTSC_TIMING;
}

/** Border padding around the 256×192 active display, in output pixels — the
 *  same clean 320×240 (4:3) window the MSX/Einstein use. */
export const CV_BORDER_LEFT = (320 - VDP_WIDTH) >> 1;  // 32
export const CV_BORDER_TOP = (240 - VDP_HEIGHT) >> 1;  // 24

/** Output RGBA buffer geometry (active area + border). */
export const CV_SCREEN_WIDTH = VDP_WIDTH + CV_BORDER_LEFT * 2;   // 320
export const CV_SCREEN_HEIGHT = VDP_HEIGHT + CV_BORDER_TOP * 2;  // 240
