/**
 * The phosphor mask as a small repeating tile of output pixels.
 *
 * Working the pattern out here rather than per fragment lets each dot or
 * stripe be integrated over the pixels it covers, so an odd pitch does not
 * alias, and lets the tile be balanced: every channel has the same mean, so a
 * white picture stays white, and that mean is known, so the tube shader can
 * keep the picture's brightness whatever the mask.
 */

import { MASK_APERTURE, MASK_SHADOW, MASK_SLOT } from '@/display/look.ts';

export interface MaskTile {
  readonly width: number;
  readonly height: number;
  /** RGBA, the light each channel passes (0-255). */
  readonly data: Uint8Array;
  /** Mean transmission of every channel, 0-1. */
  readonly mean: number;
}

/**
 * Output pixels to a millimetre of pitch, whatever the scale: a bigger picture
 * gets more of the mask, not bigger dots. This is about 2.5 times life size for
 * a 14-inch tube shown at 2x, which was picked by eye. At its true size nearly
 * every mask would be finer than three pixels, and all would look the same.
 */
const PX_PER_MM = 6;
/** Red, green and blue need a pixel each. */
const MIN_TRIAD_PX = 3;
const MAX_TRIAD_PX = 24;
/** Samples per pixel along each axis. */
const SUB = 8;

/** Output pixels across one phosphor triad. Whole, so the pattern repeats
 *  exactly; a pitch finer than the display can show stops at one pixel per
 *  colour. */
export function triadPixels(pitchMm: number): number {
  return Math.max(MIN_TRIAD_PX, Math.min(MAX_TRIAD_PX, Math.round(pitchMm * PX_PER_MM)));
}

/** A finest-pitch grille with red and blue sharing a pixel, green the next. */
export const PAIRED_TRIAD_PX = 2;

/**
 * The triad to draw at `linePx` output pixels to a picture line, which is also
 * how wide one of the machine's square pixels is. At two, a three-pixel grille
 * would give each letter stroke two of the three colours, a different two each
 * time, and text would fade in and out along the line. In pairs, every stroke
 * has all three. At one, three would span three whole pixels of the picture and
 * look coarse, so it has the same pairs, half as many across. Only a grille has
 * nothing but vertical stripes to pair up.
 */
export function fittedTriad(mask: number, pitchMm: number, linePx: number): number {
  const triad = triadPixels(pitchMm);
  return mask === MASK_APERTURE && triad === MIN_TRIAD_PX && Math.round(linePx) <= 2 ? PAIRED_TRIAD_PX : triad;
}

/**
 * The strength that gives paired stripes the light-to-dark contrast `strength`
 * gives three separate ones. Each colour has half the pixels, not a third, so
 * its lit ones gain less for the same strength.
 */
export const pairedStrength = (strength: number): number => 3 * strength / (2 + strength);

/** Whether the point (x, y), in pixels, is on phosphor `ch` (0 red .. 2 blue). */
type Pattern = (x: number, y: number, ch: number) => boolean;

/** Distance from `x` to the nearest repeat of `centre` with period `period`. */
function wrapped(x: number, centre: number, period: number): number {
  const d = Math.abs(((x - centre) % period + period) % period);
  return Math.min(d, period - d);
}

function pattern(mask: number, triad: number): { width: number; height: number; lit: Pattern } | null {
  // Four pixels do not share out three ways: split evenly, green would straddle
  // two half-lit ones and come through bright whites better than red and blue
  // do. Give each colour a pixel and leave the fourth black.
  const dot = triad === 4 ? 1 : triad / 3;
  // Below this the black between phosphors is thinner than a pixel can show,
  // and drawing it only dims one colour against the others.
  const fill = triad >= 6 ? 0.84 : 1;
  switch (mask) {
    case MASK_APERTURE:
      if (triad === PAIRED_TRIAD_PX) {
        return { width: 2, height: 1, lit: (x, _y, ch) => (x < 1) === (ch !== 1) };
      }
      return {
        width: triad, height: 1,
        lit: (x, _y, ch) => wrapped(x, (ch + 0.5) * dot, triad) <= dot * fill / 2,
      };
    case MASK_SLOT: {
      // Neighbouring triads sit half a slot apart, like bricks.
      const slot = Math.max(4, Math.round(triad * 1.3 / 2) * 2);
      const bridge = Math.max(1, slot * 0.18);
      return {
        width: triad * 2, height: slot,
        lit: (x, y, ch) => {
          if (wrapped(x, (ch + 0.5) * dot, triad) > dot * fill / 2) return false;
          const shift = x < triad ? 0 : slot / 2;
          return ((y + shift) % slot) >= bridge;
        },
      };
    }
    case MASK_SHADOW: {
      // Dots in a triangular lattice: alternate rows are half a triad across.
      // At one pixel per colour a half triad is not a whole number of pixels,
      // so the row steps by one and is two pixels deep to stay visible.
      const row = Math.max(2, Math.round(dot * 0.866));
      const step = triad < 6 ? Math.floor(triad / 2) : triad / 2;
      const radius = dot * 0.56;
      return {
        width: triad, height: row * 2,
        lit: (x, y, ch) => {
          const odd = y >= row;
          const dx = wrapped(x, (ch + 0.5) * dot + (odd ? step : 0), triad);
          if (triad < 6) return dx <= dot / 2;
          const dy = (y % row) - row / 2;
          return dx * dx + dy * dy <= radius * radius;
        },
      };
    }
    default:
      return null;
  }
}

/** Build the tile for a mask, or null when the mask has no phosphor pattern. */
export function buildMaskTile(mask: number, triad: number): MaskTile | null {
  const p = pattern(mask, triad);
  if (!p) return null;
  const { width, height, lit } = p;
  const cover = new Float64Array(width * height * 3);
  const sums = [0, 0, 0];
  let peak = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let ch = 0; ch < 3; ch++) {
        let hits = 0;
        for (let sy = 0; sy < SUB; sy++) {
          for (let sx = 0; sx < SUB; sx++) {
            if (lit(x + (sx + 0.5) / SUB, y + (sy + 0.5) / SUB, ch)) hits++;
          }
        }
        const c = hits / (SUB * SUB);
        cover[(y * width + x) * 3 + ch] = c;
        sums[ch] += c;
        peak = Math.max(peak, c);
      }
    }
  }
  // A triad that does not divide by three gives its colours unequal shares.
  // Bring each down to the weakest so white stays neutral.
  const low = Math.min(...sums);
  const data = new Uint8Array(width * height * 4);
  let total = 0;
  for (let i = 0; i < width * height; i++) {
    for (let ch = 0; ch < 3; ch++) {
      const v = Math.round(cover[i * 3 + ch] * (low / sums[ch]) / peak * 255);
      data[i * 4 + ch] = v;
      total += v;
    }
    data[i * 4 + 3] = 255;
  }
  return { width, height, data, mean: total / (width * height * 3 * 255) };
}
