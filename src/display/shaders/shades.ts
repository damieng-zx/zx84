/** The few brightnesses of a flat panel, and the patterns that make up the rest. */

import { PLASMA_RISE } from '@/display/lcd.ts';

export const SHADES = `
  uniform float u_shades;        // brightnesses to pick from, or 0 for no limit
  uniform bool u_shadeDither;    // patterns for the ones between
  uniform bool u_plasma;

  /** The light a panel makes of a grey. */
  vec3 lightOf(vec3 c) { return u_plasma ? pow(c, vec3(${PLASMA_RISE})) : toLinear(c); }

  /** The order in which the dots of each 4x4 block come on, from 0 to 1: every
   *  one as far as can be from those before it (Bayer's). */
  float turn(ivec2 dot) {
    int a = dot.x ^ dot.y, b = dot.y;
    int order = (a & 1) << 3 | (b & 1) << 2 | (a & 2) | (b & 2) >> 1;
    return (float(order) + 0.5) / 16.0;
  }

  /** A colour in the shades the panel has, at one dot of the pattern. */
  vec3 shaded(vec3 c, ivec2 dot) {
    float most = u_shades - 1.0;
    if (!u_shadeDither) return floor(c * most + 0.5) / most;
    // As many of each block get the higher of two shades as give the light of
    // the one between them. The odd bit keeps a shade it has from rounding down.
    vec3 low = floor(c * most + 0.001), high = min(low + 1.0, most);
    vec3 from = lightOf(low / most), to = lightOf(high / most);
    vec3 share = (lightOf(c) - from) / max(to - from, 1e-6);
    return mix(low, high, step(vec3(turn(dot)), share)) / most;
  }
`;
