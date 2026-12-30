/**
 * TI-99/4A clocks, geometry and address map.
 *
 * The CPU's 3 MHz comes from its own 12 MHz crystal, and the video chip runs
 * from 10.738635 MHz, so a television line is not a whole number of CPU clocks:
 * 342 pixels at 5.3693175 MHz are 191.09 of them.
 */

export const TI99_CPU_CLOCK = 3_000_000;
/** The video chip's crystal, halved: one pixel. */
export const TI99_PIXEL_CLOCK = 10_738_635 / 2;
/** The sound chip runs from the video chip's 3.579545 MHz output. */
export const TI99_SOUND_CLOCK = 10_738_635 / 3;

const PIXELS_PER_LINE = 342;
export const TI99_CLOCKS_PER_LINE = TI99_CPU_CLOCK * PIXELS_PER_LINE / TI99_PIXEL_CLOCK;
export const TI99_ACTIVE_LINES = 192;
/** A TMS9918A (NTSC) or TMS9929A (PAL) frame. */
export const TI99_NTSC_LINES = 262;
export const TI99_PAL_LINES = 313;

export const TI99_SCREEN_WIDTH = 320;
export const TI99_SCREEN_HEIGHT = 240;
export const TI99_BORDER_LEFT = 32;
export const TI99_BORDER_TOP = 24;

// ── Wait states ────────────────────────────────────────────────────────────

/** Everything but the console ROM and the scratch-pad RAM is on an 8-bit bus:
 *  a word goes through in two halves, which costs four clocks. */
export const TI99_BUS_WAIT = 4;
/** The sound chip holds READY low for about 32 of its own clocks after a write
 *  (SN76489AN data sheet), which is 27 of the CPU's. */
export const TI99_SOUND_WAIT = 27;
/** UNVERIFIED: a GROM holds READY for every access. No source with the figure
 *  was found; this is three periods of its 447 kHz clock. */
export const TI99_GROM_WAIT = 20;

// ── Firmware ───────────────────────────────────────────────────────────────

export const TI99_ROM_SIZE = 0x2000;
/** Three 8K GROM addresses' worth. A real GROM holds 6K; dumps keep the gaps. */
export const TI99_GROM_SIZE = 0x6000;
export const TI99_FIRMWARE_SIZE = TI99_ROM_SIZE + TI99_GROM_SIZE;
