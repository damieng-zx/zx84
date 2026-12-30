/**
 * The TIA's 128 colours, numbered as programs number them: a colour register's
 * bits 7-4 are the hue and bits 3-1 the brightness, so entry n is the register
 * value over two.
 *
 * On both TV standards a hue is an angle of the colour signal, and hue 0 is
 * grey. NTSC hues 1 to 15 go right round from gold through red, blue and green
 * in even steps. PAL has 12, going both ways from yellow: the even ones through
 * red to violet and the odd ones through green to blue. 1, 14 and 15 are grey.
 */

import type { TvStandard } from './constants.ts';

const SATURATION = 0.27;

/** Each hue's angle in degrees, or null for grey. */
const NTSC_ANGLES = Array.from({ length: 16 }, (_, hue) => (hue === 0 ? null : 170 - (hue - 1) * 25.7));
const PAL_ANGLES = Array.from({ length: 16 }, (_, hue) =>
  hue < 2 || hue > 13 ? null : hue % 2 === 0 ? 165 - (hue - 2) * 13.5 : 205 + (hue - 3) * 13.5);

const channel = (v: number): number => Math.round(Math.min(1, Math.max(0, v)) * 255);

/** The colours as ABGR words, as in the frame buffer. */
function colors(angles: readonly (number | null)[]): Uint32Array {
  return Uint32Array.from({ length: 128 }, (_, n) => {
    const degrees = angles[n >> 3];
    const y = (n & 7) / 7;
    const angle = ((degrees ?? 0) * Math.PI) / 180;
    const u = degrees === null ? 0 : SATURATION * Math.cos(angle);
    const v = degrees === null ? 0 : SATURATION * Math.sin(angle);
    const r = channel(y + 1.14 * v);
    const g = channel(y - 0.395 * u - 0.581 * v);
    const b = channel(y + 2.032 * u);
    return (0xFF000000 | (b << 16) | (g << 8) | r) >>> 0;
  });
}

export const TIA_NTSC_COLORS: Uint32Array = colors(NTSC_ANGLES);
export const TIA_PAL_COLORS: Uint32Array = colors(PAL_ANGLES);

export const tiaColors = (standard: TvStandard): Uint32Array =>
  (standard === 'pal' ? TIA_PAL_COLORS : TIA_NTSC_COLORS);
