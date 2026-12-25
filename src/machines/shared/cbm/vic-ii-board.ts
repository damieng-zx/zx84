/**
 * What the Commodore 64 and the Commodore 128 share around their VIC-II: the
 * TV-standard timing of the line and frame, the part of the frame a screen
 * shows, and the sixteen colours.
 *
 * The VIC-II runs the machine: its dot clock divided by eight is the CPU's
 * phi2, so one CPU cycle is eight pixels. PAL (the 6569, and the 128's 8566)
 * has 63 cycles a line and 312 lines; NTSC (the 6567R8 and the 8564) 65 cycles
 * and 263 lines. The constants below are the PAL machine's; `vicBoardTiming`
 * gives either.
 */

import { VIC_FIRST_X, VIC_SCREEN_WIDTH } from '@/cores/vic-ii.ts';
import type { DisplayChoice, SettingsView } from '@/machines/machine.ts';

/** CPU (phi2) clock of a PAL machine: 17.734475 MHz / 18. */
export const VIC_PAL_CPU_CLOCK = 985_248;
/** CPU (phi2) clock of an NTSC machine: 14.31818 MHz / 14. */
export const VIC_NTSC_CPU_CLOCK = 1_022_727;
export const VIC_PAL_CYCLES_PER_LINE = 63;
export const VIC_PAL_LINES_PER_FRAME = 312;
export const VIC_PAL_CYCLES_PER_FRAME = VIC_PAL_CYCLES_PER_LINE * VIC_PAL_LINES_PER_FRAME;

/**
 * The visible picture, in the VIC-II's sprite X coordinates and raster lines:
 * 32 pixels of border either side of the 320-pixel display window (X 24-343)
 * and the lines from 16 to 287, around the 200-line window (lines 51-250).
 * This is the area a PAL television shows of the frame.
 */
export const VIC_BOARD_FIRST_X = VIC_FIRST_X;
export const VIC_BOARD_FIRST_LINE = 16;
export const VIC_BOARD_SCREEN_WIDTH = VIC_SCREEN_WIDTH;
export const VIC_BOARD_SCREEN_HEIGHT = 272;
export const VIC_BOARD_ACTIVE_WIDTH = 320;
export const VIC_BOARD_ACTIVE_HEIGHT = 200;
/** Where the display window starts in the frame buffer. */
export const VIC_BOARD_BORDER_LEFT = 24 - VIC_BOARD_FIRST_X;
export const VIC_BOARD_BORDER_TOP = 51 - VIC_BOARD_FIRST_LINE;

/**
 * Everything about the machine that follows the TV standard. The cycles of
 * the line are the VIC-II's: the 40-column display window sits at the same
 * cycles (c-accesses 15-54) on both chips, and the NTSC chip's two extra
 * cycles come after the sprite-DMA check, so the sprite fetches and the row
 * counter update move two cycles later in the line.
 */
export interface VicBoardTiming {
  readonly ntsc: boolean;
  /** CPU (phi2) clock in Hz. */
  readonly clockHz: number;
  readonly cyclesPerLine: number;
  readonly linesPerFrame: number;
  readonly cyclesPerFrame: number;
  /** First raster line in the frame buffer, and how many lines it holds. */
  readonly firstLine: number;
  readonly screenHeight: number;
  /** Frame-buffer rows above the 200-line display window (line 51). */
  readonly borderTop: number;
  /** Line cycle (0-based) of the RC/VCBASE update and the first sprite
   *  pointer fetch (Bauer's cycle 58 on PAL). */
  readonly lineEndCycle: number;
}

export function vicBoardTiming(ntsc: boolean): VicBoardTiming {
  if (!ntsc) {
    return {
      ntsc, clockHz: VIC_PAL_CPU_CLOCK, cyclesPerLine: VIC_PAL_CYCLES_PER_LINE,
      linesPerFrame: VIC_PAL_LINES_PER_FRAME, cyclesPerFrame: VIC_PAL_CYCLES_PER_FRAME,
      firstLine: VIC_BOARD_FIRST_LINE, screenHeight: VIC_BOARD_SCREEN_HEIGHT,
      borderTop: VIC_BOARD_BORDER_TOP, lineEndCycle: 57,
    };
  }
  // 17.734472 MHz crystal / 14 / 8 on the NTSC board: 1.022727 MHz, 263 lines
  // of 65 cycles = 59.83 Hz. A TV shows about 235 of the lines.
  const firstLine = 27;
  return {
    ntsc, clockHz: VIC_NTSC_CPU_CLOCK, cyclesPerLine: 65, linesPerFrame: 263,
    cyclesPerFrame: 65 * 263, firstLine, screenHeight: 235, borderTop: 51 - firstLine,
    lineEndCycle: 59,
  };
}

export type VicColorMap = 'colodore' | 'lemon64' | 'c64hq' | 'frodo' | 'magazine';

/** RGB values as 32-bit pixels for a little-endian RGBA frame buffer. */
const pack = (rgb: readonly number[]): Uint32Array => Uint32Array.from(rgb,
  c => (0xFF000000 | ((c & 0xFF) << 16) | (c & 0xFF00) | (c >> 16)) >>> 0);

/**
 * The VIC-II's sixteen colours.
 *
 * The chip makes them as luminance and chroma, so any RGB set is one person's
 * measurement or taste. Each is credited to its maker below.
 */
export const VIC_PALETTES: Readonly<Record<VicColorMap, Uint32Array>> = {
  // By Philip Timmermann, from measurements of a PAL chip (colodore.com).
  colodore: pack([
    0x000000, 0xFFFFFF, 0x96282E, 0x5BD6CE, 0x9F2DAD, 0x41B936, 0x2724C4, 0xEFF347,
    0x9F4815, 0x5E3500, 0xDA5F66, 0x474747, 0x787878, 0x91FF84, 0x6864FF, 0xAEAEAE,
  ]),
  // By Kim Lemon of lemon64.com, for the screenshots there.
  lemon64: pack([
    0x000000, 0xFFFFFF, 0x8B3E42, 0x7CD3CD, 0x9746A0, 0x5CB254, 0x3C39A9, 0xE3E76E,
    0x945731, 0x593C07, 0xCD777C, 0x505050, 0x838383, 0xAFF8A6, 0x7F7DF4, 0xBABABA,
  ]),
  // Named for C64HQ, probably the web site.
  c64hq: pack([
    0x0A0A0A, 0xFFF8FF, 0x851F02, 0x65CDA8, 0xA73B9F, 0x4DAB19, 0x1A0C92, 0xEBE353,
    0xA94B02, 0x441E00, 0xD28074, 0x464646, 0x8B8B8B, 0x8EF68E, 0x4D91D1, 0xBABABA,
  ]),
  // Named for Frodo, the emulator by Christian Bauer.
  frodo: pack([
    0x000000, 0xFFFFFF, 0xCC0000, 0x00FFCC, 0xFF00FF, 0x00CC00, 0x0000CC, 0xFFFF00,
    0xFF8800, 0x884400, 0xFF8888, 0x444444, 0x888888, 0x88FF88, 0x8888FF, 0xCCCCCC,
  ]),
  // ZX84's own, with the feel of the Spectrum's palette of that name.
  magazine: pack([
    0x1C121B, 0xCED3D9, 0x9A4732, 0x87B0C7, 0xA55274, 0x70A078, 0x415A8C, 0xD9BB68,
    0x975E3A, 0x734933, 0xBB8559, 0x61584D, 0x82796E, 0xA9C9A2, 0x5E80B4, 0xA69C92,
  ]),
};

/** The default colours, before any setting is read. */
export const VIC_PALETTE: Uint32Array = VIC_PALETTES.colodore;

/** The Display pane's choice of them, for every machine with a VIC-II. */
export const VIC_COLOR_MAP_CHOICE: DisplayChoice = {
  setting: 'c64-color-map',
  options: [
    { value: 'colodore', label: 'Colodore', title: 'Measured from a PAL C64' },
    { value: 'lemon64', label: 'Lemon64', title: 'Softer, from the screenshots on lemon64.com' },
    { value: 'c64hq', label: 'C64HQ', title: 'Warm browns and a sky blue' },
    { value: 'frodo', label: 'Frodo', title: 'Bright, from the Frodo emulator' },
    { value: 'magazine', label: 'Magazine', title: 'Muted and dusky, softened towards purple' },
  ],
};

/** The colours the Color map setting picks. */
export const vicPalette = (view: SettingsView): Uint32Array =>
  VIC_PALETTES[view.get<VicColorMap>('c64-color-map', 'colodore')] ?? VIC_PALETTE;

/** Colour names, for the debugger. */
export const VIC_COLOUR_NAMES: readonly string[] = [
  'black', 'white', 'red', 'cyan', 'purple', 'green', 'blue', 'yellow',
  'orange', 'brown', 'light red', 'dark grey', 'grey', 'light green', 'light blue', 'light grey',
];
