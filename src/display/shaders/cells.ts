/**
 * What an LCD and a plasma panel have in common: a grid of cells, one for each
 * of the machine's pixels. Follows FACE, and needs a `litAt` from the shader.
 */

import { SHADES } from '@/display/shaders/shades.ts';

export const CELLS = SHADES + `
  uniform vec2 u_cells;          // emulator pixels shown, across and down
  uniform float u_softness;
  uniform float u_strength;      // of the pattern of cells
  uniform float u_gap;           // share of a cell between its pixel and the next
  uniform vec2 u_ditherShift;    // dots the pattern moves on by from cell to cell
  uniform float u_uneven;        // patchiness of the light
  uniform float u_banding;       // difference between the chips driving the columns
  uniform bool u_dither;
  uniform float u_frame;

  /** How far on the pixel at uv is, from 0 to 1. */
  float litAt(vec2 uv);

  /** The two rows of the picture about a row position, as the middle of the
   *  first and the share of the second. They blend only within the output pixel
   *  that straddles them (or wider, for a soft picture). */
  vec2 rowsAt(float row) {
    float width = max(u_rows / u_out.y, u_softness * 1.4);
    float first = floor(row - 0.5) + 0.5;
    return vec2(first, clamp((row - first - 0.5) / width + 0.5, 0.0, 1.0));
  }

  /** Share of the output pixel at p (in cells, w cells wide) that falls in the
   *  part of each cell from lo to hi. */
  float cover(float p, float w, float lo, float hi) {
    float a = p - 0.5 * w, b = p + 0.5 * w;
    return ((floor(b) - floor(a)) * (hi - lo)
      + clamp(fract(b), lo, hi) - clamp(fract(a), lo, hi)) / w;
  }

  /** A colour in the shades the panel has, dithered in the dots of the display
   *  itself: at is the place, in cells. */
  vec3 shadedHere(vec3 c, vec2 at) {
    return u_shades > 1.0 ? shaded(c, ivec2(gl_FragCoord.xy + floor(at) * u_ditherShift)) : c;
  }

  /** Area of a unit gaussian to the left of each of z (logistic approximation). */
  vec4 cdf(vec4 z) { return 0.5 + 0.5 * tanh(0.851 * z); }

  /** How far the pixels round about a point (in cells) are on, by how near they
   *  are: 1 in the middle of many that all are. */
  float litNear(vec2 at) {
    const float SPREAD = 0.6;
    vec2 first = floor(at + 0.5) - 2.0;
    vec4 cells = vec4(0.0, 1.0, 2.0, 3.0);
    vec4 x = first.x + cells - at.x, y = first.y + cells - at.y;
    vec4 across = cdf((x + 1.0) / SPREAD) - cdf(x / SPREAD);
    vec4 down = cdf((y + 1.0) / SPREAD) - cdf(y / SPREAD);
    float sum = 0.0;
    for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
      vec2 middle = (first + vec2(float(i), float(j)) + 0.5) / u_cells;
      if (all(greaterThan(middle, vec2(0.0))) && all(lessThan(middle, vec2(1.0))))
        sum += across[i] * down[j] * litAt(middle);
    }
    return min(sum, 1.0);
  }

  /** Smooth patches, 0 to 1, about one unit across. */
  float patches(vec2 p) {
    vec2 at = floor(p), f = p - at;
    f *= f * (3.0 - 2.0 * f);
    return mix(mix(hash(vec3(at, 1.0)), hash(vec3(at + vec2(1.0, 0.0), 1.0)), f.x),
               mix(hash(vec3(at + vec2(0.0, 1.0), 1.0)), hash(vec3(at + 1.0, 1.0)), f.x), f.y);
  }

  /** The light of a column, 1 for an average one. A chip drives each tenth of the
   *  width: no two are quite alike, and each is brightest by its own amount at
   *  one end. Photographs of a plasma panel have stripes about 2% either way,
   *  with the odd line of 5%, which is about what half strength gives. */
  float stripes(float x) {
    if (u_banding == 0.0) return 1.0;
    float chip = floor(x * 10.0), across = x * 10.0 - chip;
    float level = hash(vec3(chip, 0.0, 3.0)) - 0.5;
    float end = hash(vec3(chip, 0.0, 4.0)) * exp(-across / 0.12);
    return 1.0 + u_banding * (0.12 * level + 0.11 * end - 0.007);
  }
`;
