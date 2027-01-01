/**
 * Tatung Einstein TC-01 hardware constants.
 *
 * The Einstein is driven by a Z80A at 4 MHz. Video comes from a TMS9918A/9929A
 * VDP (its geometry lives in `cores/tms9918a.ts`); this file adds the border
 * padding that frames the 256×192 active area, plus the machine clocks.
 */

import { VDP_WIDTH, VDP_HEIGHT } from '@/cores/tms9918a.ts';

/** Floppy drives the machine takes (the WD1772's two select lines). */
export const EINSTEIN_MAX_DRIVES = 2;

/** Z80 clock (Hz). */
export const EINSTEIN_CPU_CLOCK = 4_000_000;

/**
 * AY-3-8910 clock on the Einstein (Hz). The PSG is fed a 2 MHz clock derived
 * from the system clock. (Confirmed against the TC-01 service manual.)
 */
export const EINSTEIN_AY_CLOCK = 2_000_000;

/** PAL field rate — the TC-01 uses the TMS9929A (50 Hz). */
export const EINSTEIN_FRAME_HZ = 50;

/** Nominal T-states per frame (4 MHz / 50 Hz). Used for the headless tick
 *  budget and the debugger register readout, mirroring the CPC. */
export const EINSTEIN_T_PER_FRAME = Math.round(EINSTEIN_CPU_CLOCK / EINSTEIN_FRAME_HZ);

/** Border padding around the 256×192 active display, in output pixels. Chosen
 *  to give a clean 320×240 (4:3) window with a modest border. */
export const EINSTEIN_BORDER_LEFT = (320 - VDP_WIDTH) >> 1;  // 32
export const EINSTEIN_BORDER_TOP = (240 - VDP_HEIGHT) >> 1;  // 24

/** Output RGBA buffer geometry (active area + border). */
export const EINSTEIN_SCREEN_WIDTH = VDP_WIDTH + EINSTEIN_BORDER_LEFT * 2;   // 320
export const EINSTEIN_SCREEN_HEIGHT = VDP_HEIGHT + EINSTEIN_BORDER_TOP * 2;  // 240

// ── Einstein 256 (V9938) geometry ────────────────────────────────────────

/** Border padding around the 512×212 V9938 active display, giving the same
 *  240-line window height as the TC-01. */
export const EINSTEIN_256_BORDER_LEFT = 32;
export const EINSTEIN_256_BORDER_TOP = 14;

/** Output RGBA buffer geometry for the 256 (active area + border). */
export const EINSTEIN_256_SCREEN_WIDTH = 512 + EINSTEIN_256_BORDER_LEFT * 2;   // 576
export const EINSTEIN_256_SCREEN_HEIGHT = 212 + EINSTEIN_256_BORDER_TOP * 2;   // 240

/** The V9938's IM 2 interrupt vector on the Einstein 256 daisy chain. */
export const EINSTEIN_256_VDP_INT_VECTOR = 0xFE;

/** Board interrupt sources below the CTC and PIO on the daisy chain, in
 *  priority order (MAME einstein.cpp): keyboard → ADC → fire. Each has a
 *  pending bit and a mask bit in EinsteinMachine.boardIntPending/Mask. */
export const EINSTEIN_INT_KEY = 0x01;
export const EINSTEIN_INT_ADC = 0x02;
export const EINSTEIN_INT_FIRE = 0x04;

/** IM 2 vectors the board drives for those sources (MAME's daisy devices):
 *  one data line pulled low per source, as for the 256's VDP (0xFE). */
export const EINSTEIN_KEY_INT_VECTOR = 0xF7;
export const EINSTEIN_ADC_INT_VECTOR = 0xFB;
export const EINSTEIN_FIRE_INT_VECTOR = 0xFD;

/** ADC0844 conversion time before INTR asserts: the data sheet's typical 30µs, at
 *  4MHz. Its limit is 40µs, but Hustler reads a result 39µs after asking for it. */
export const EINSTEIN_ADC_CONVERSION_T = 120;
