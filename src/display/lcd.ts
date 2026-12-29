/**
 * Flat panels: what a liquid crystal, or a grid of neon lamps, does to the
 * picture where a tube would have a phosphor, a beam and a mask.
 */

export type Panel = 'color' | 'yellow' | 'green' | 'blue' | 'olive' | 'grey' | 'plasma';

export const PANELS: readonly { id: Panel; label: string }[] = [
  { id: 'color', label: 'Color' },
  { id: 'yellow', label: 'Yellow-green' },
  { id: 'green', label: 'Green' },
  { id: 'blue', label: 'Blue' },
  { id: 'olive', label: 'Olive' },
  { id: 'grey', label: 'Grey' },
  { id: 'plasma', label: 'Orange plasma' },
];

export function parsePanel(v: string): Panel {
  return PANELS.find(p => p.id === v)?.id ?? 'color';
}

type Rgb = readonly [number, number, number];

/** The two colours of a monochrome LCD (sRGB, 0-1). */
export interface PanelColors {
  /** What shows between the pixels, and through those that are off. */
  readonly ground: Rgb;
  /** A pixel that is on. */
  readonly ink: Rgb;
  /** Whether the ink is the dark one, so that black turns pixels on. */
  readonly darkInk: boolean;
}

const rgb = (r: number, g: number, b: number): Rgb => [r / 255, g / 255, b / 255];

/** The first three are measured from photographs of character modules, away
 *  from the hot spots and shadows at their edges; the others are by eye. */
const COLORS: Record<Panel, PanelColors | null> = {
  color: null,
  yellow: { ground: rgb(146, 174, 3), ink: rgb(12, 18, 4), darkInk: true },
  green: { ground: rgb(76, 150, 32), ink: rgb(6, 32, 34), darkInk: true },
  blue: { ground: rgb(88, 126, 250), ink: rgb(205, 212, 255), darkInk: false },
  olive: { ground: rgb(158, 178, 71), ink: rgb(33, 48, 31), darkInk: true },
  grey: { ground: rgb(199, 204, 194), ink: rgb(43, 46, 54), darkInk: true },
  plasma: null,
};

/** The two colours of a monochrome LCD; null for a colour one, and for a
 *  plasma panel, whose colour depends on how brightly it glows. */
export const panelColors = (p: Panel): PanelColors | null => COLORS[p];

/** The Shades setting: how many brightnesses a pixel has, or each colour of one.
 *  A place past the most it can be held to means no limit. */
export const MIN_SHADES = 2;
export const ALL_SHADES = 17;

/** Who makes up the shades between, with patterns of the two either side: no one,
 *  the machine in its own pixels, or the display in its much finer ones. */
export const DITHER_NONE = 0;
export const DITHER_MACHINE = 1;
export const DITHER_DISPLAY = 2;

/**
 * Dots a display's pattern has to move on by from one cell to the next, for
 * cells `cellPx` output pixels across. The pattern repeats every four, so on
 * cells an even number wide the same few of its dots would always fall in the
 * gaps, and the picture would come out too bright or too dark.
 */
export const ditherShift = (cellPx: number): number => (Math.round(cellPx) % 2 === 0 ? 1 : 0);

/** The light of a plasma cell, as a power of the grey it is sent. It is fired for
 *  longer to look brighter, so its light follows the grey nearly in proportion,
 *  not as a tube's or an LCD's does. */
export const PLASMA_RISE = 1.2;

export const SUBPIXELS_NONE = 0;
export const SUBPIXELS_RGB = 1;
export const SUBPIXELS_BGR = 2;

/**
 * How much of a change is still to come one frame later, on a panel with this
 * response time. That is quoted as the time from 10% to 90% of the way, which
 * for an exponential is ln 9 of its time constants.
 */
export function responseLag(ms: number, refreshHz: number): number {
  return ms > 0 ? Math.exp(-Math.log(9) * 1000 / refreshHz / ms) : 0;
}

/** The part of a pixel's width, and of its height, the wiring takes up. */
export const PIXEL_GAP = 0.2;
/** The same for a plasma panel, whose lamps are small and well apart: measured
 *  from a close-up of a Toshiba T3200. */
export const PLASMA_GAP = 0.35;
/** Strength of the coloured stripes: stronger ones darken white too much. */
const STRIPES = 0.6;

/** The pattern of a panel's pixels, as the shader takes it. */
export interface PixelPattern {
  readonly strength: number;
  readonly gap: number;
  readonly stripes: number;
}

/**
 * Stripes narrower than an output pixel beat against the pixel grid and band
 * the picture with colour. So none are drawn below two output pixels to a cell,
 * and up to three only as far as they come out clean: at exactly two they do.
 */
function stripesShown(cellPx: number): number {
  if (Math.abs(cellPx - 2) < 0.01) return 1;
  return Math.max(0, Math.min(1, cellPx - 2));
}

/**
 * The gaps and stripes to draw together for cells `cellPx` output pixels wide.
 * They share one strength, the greater of the two, and the lesser is made
 * fainter within the pattern.
 */
export function pixelPattern(grid: number, subpixels: number, cellPx: number): PixelPattern {
  const stripes = subpixels === SUBPIXELS_NONE ? 0 : STRIPES * stripesShown(cellPx);
  const strength = Math.max(grid, stripes);
  if (strength <= 0) return { strength: 0, gap: 0, stripes: 0 };
  return { strength, gap: PIXEL_GAP * (grid / strength), stripes: stripes / strength };
}
