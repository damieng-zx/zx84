/** Atari 2600 hardware constants. See docs/plans/atari-2600.md §1. */

/** The TIA divides its crystal, one cycle per colour clock, by three for the CPU. */
export const CLOCKS_PER_CYCLE = 3;

/** A line is 228 colour clocks: 68 blanked, then 160 pixels. */
export const CLOCKS_PER_LINE = 228;
export const BLANK_CLOCKS = 68;
export const CYCLES_PER_LINE = CLOCKS_PER_LINE / CLOCKS_PER_CYCLE;
export const PICTURE_WIDTH = CLOCKS_PER_LINE - BLANK_CLOCKS;

/** A frame that has had no sync by now has lost it. */
export const LONGEST_FRAME_LINES = 400;
/** A sync sooner than this after the last is not a new frame. */
export const SHORTEST_FRAME_LINES = 131;

export type TvStandard = 'ntsc' | 'pal';

/** What differs between a console made for one TV standard and the other. */
export interface TvTiming {
  readonly standard: TvStandard;
  /** The crystal: colour clocks a second. */
  readonly clockHz: number;
  /** The lines of a standard frame. The program decides how many it really
   *  makes, by when it turns the vertical sync on. */
  readonly lines: number;
  /** The part of the frame that is shown, counted from the line the vertical
   *  sync starts on. Atari's advice was a picture from line 40 (48 for PAL), 192
   *  lines high (228), but programs start and end theirs where they please: this
   *  takes in nearly all of what the ones we have draw. */
  readonly firstLine: number;
  readonly height: number;
  /** The width of a pixel over its height: the square-pixel rate (12 3/11 MHz
   *  or 14.75 MHz) over the colour clock, halved because a frame has one
   *  field's lines. */
  readonly pixelAspect: number;
  /** Colour subcarrier cycles in a pixel. */
  readonly carrierPerPixel: number;
}

/** The crystal is the colour subcarrier itself. */
const NTSC_CLOCK = 3_579_545;
/** The subcarrier, 4.43361875 MHz, by 4/5. */
const PAL_CLOCK = 3_546_895;

export const TV_TIMING: Readonly<Record<TvStandard, TvTiming>> = {
  ntsc: {
    standard: 'ntsc', clockHz: NTSC_CLOCK, lines: 262, firstLine: 34, height: 228,
    pixelAspect: 12 / 7, carrierPerPixel: 1,
  },
  pal: {
    standard: 'pal', clockHz: PAL_CLOCK, lines: 312, firstLine: 34, height: 278,
    pixelAspect: 14_750_000 / PAL_CLOCK / 2, carrierPerPixel: 1.25,
  },
};

/** What the cartridge slot gives a cartridge. */
export const CART_WINDOW = 0x1000;
