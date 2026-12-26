/**
 * The flat panel, in place of the tube: a light behind a grid of shutters.
 * Each cell is one of the machine's pixels. In linear light throughout.
 */

import { FRAG_HEAD } from '@/display/shaders/common.ts';
import { FACE } from '@/display/shaders/face.ts';

/**
 * This frame, as far as the crystals have got with it. Worked out in display
 * steps, and never by less than one of them, or rounding to the target's 8 bits
 * would leave the last trace of every change on screen for good.
 */
export const FRAG_RESPONSE = FRAG_HEAD + `
  uniform sampler2D u_now;
  uniform sampler2D u_before;
  uniform float u_lag;           // share of a change left after a frame
  void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    vec3 before = toDisplay(texelFetch(u_before, p, 0).rgb);
    vec3 change = toDisplay(texelFetch(u_now, p, 0).rgb) - before;
    vec3 most = max(abs(change) * (1.0 - u_lag), 1.0 / 255.0);
    o_color = vec4(toLinear(clamp(before + clamp(change, -most, most), 0.0, 1.0)), 1.0);
  }
`;

export const FRAG_PANEL = FRAG_HEAD + FACE + `
  uniform vec2 u_cells;          // emulator pixels shown, across and down
  uniform vec3 u_white;          // colour of the backlight
  uniform float u_drive;         // its brightness
  uniform float u_leak;          // light the shut crystals let by
  uniform float u_softness;
  uniform float u_strength;      // of the pattern of pixels
  uniform float u_gap;           // share of a cell between its pixel and the next
  uniform float u_stripes;       // strength of the colour stripes within it
  uniform bool u_bgr;
  uniform float u_viewAngle;
  uniform bool u_mono;
  uniform vec3 u_ground;         // the colours of a monochrome panel
  uniform vec3 u_ink;
  uniform bool u_darkInk;
  uniform float u_unlit;         // how far its pixels show when they are off
  uniform float u_grain;
  uniform float u_shadow;        // cast on the ground by the pixels that are on
  uniform float u_edgeLight;     // lamps at the ends, or below 0 a shaded rim
  uniform float u_uneven;        // patchiness of the light
  uniform bool u_dither;
  uniform float u_frame;

  /** The picture at a row position, blending two rows only within the output
   *  pixel that straddles them (or wider, for a soft picture). */
  vec3 imageAt(float x, float row) {
    float width = max(u_rows / u_out.y, u_softness * 1.4);
    float base = floor(row - 0.5) + 0.5;
    float t = clamp((row - base - 0.5) / width + 0.5, 0.0, 1.0);
    return texture(u_image, vec2(x, (base + t) / u_rows)).rgb;
  }

  /** Share of the output pixel at p (in cells, w cells wide) that falls in the
   *  part of each cell from lo to hi. */
  float cover(float p, float w, float lo, float hi) {
    float a = p - 0.5 * w, b = p + 0.5 * w;
    return ((floor(b) - floor(a)) * (hi - lo)
      + clamp(fract(b), lo, hi) - clamp(fract(a), lo, hi)) / w;
  }

  vec3 pixels(vec3 c, vec2 uv) {
    vec2 at = uv * u_cells, w = u_cells / u_out;
    float open = 1.0 - u_gap, third = open / 3.0;
    vec3 across = vec3(cover(at.x, w.x, 0.0, open));
    if (u_stripes > 0.0) {
      vec3 rgb = vec3(cover(at.x, w.x, 0.0, third), cover(at.x, w.x, third, 2.0 * third),
                      cover(at.x, w.x, 2.0 * third, open));
      across = mix(across, 3.0 * (u_bgr ? rgb.bgr : rgb), u_stripes);
    }
    // Scaled so that the most any channel passes is 1.
    float most = 1.0 + 2.0 * u_stripes;
    float mean = open * open / most;
    if (mean >= 1.0) return c;
    return through(c, across * cover(at.y, w.y, 0.0, open) / most, mean, u_strength);
  }

  float inkOf(float grey) { return u_darkInk ? 1.0 - grey : grey; }

  /** Area of a unit gaussian to the left of each of z (logistic approximation). */
  vec4 cdf(vec4 z) { return 0.5 + 0.5 * tanh(0.851 * z); }

  /** How much of the light reaching a point (in cells) the pixels round about
   *  keep off it. They sit a little above the ground, so the shadow is soft, and
   *  as light comes from above it falls slightly low. */
  float shadow(vec2 at) {
    const float SPREAD = 0.6;
    at.y -= 0.1;
    vec2 first = floor(at + 0.5) - 2.0;
    vec4 cells = vec4(0.0, 1.0, 2.0, 3.0);
    vec4 x = first.x + cells - at.x, y = first.y + cells - at.y;
    vec4 across = cdf((x + 1.0) / SPREAD) - cdf(x / SPREAD);
    vec4 down = cdf((y + 1.0) / SPREAD) - cdf(y / SPREAD);
    float sum = 0.0;
    for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
      vec2 middle = (first + vec2(float(i), float(j)) + 0.5) / u_cells;
      if (all(greaterThan(middle, vec2(0.0))) && all(lessThan(middle, vec2(1.0))))
        sum += across[i] * down[j] * inkOf(clamp(texture(u_image, middle).g, 0.0, 1.0));
    }
    return min(sum, 1.0);
  }

  /** A monochrome panel. The gaps between its pixels are plain ground, and one
   *  that is off still deepens the colour of the ground a little. */
  vec3 inked(float grey, vec2 uv) {
    vec2 at = uv * u_cells, w = u_cells / u_out;
    float open = cover(at.x, w.x, 0.0, 1.0 - u_gap) * cover(at.y, w.y, 0.0, 1.0 - u_gap);
    vec3 ground = toLinear(u_ground);
    ground = mix(ground, pow(ground, vec3(1.0 + u_unlit)), open);
    if (u_shadow > 0.0) ground *= 1.0 - u_shadow * shadow(at);
    return mix(ground, toLinear(u_ink), inkOf(grey) * mix(1.0, open, u_strength));
  }

  /** Smooth patches, 0 to 1, about one unit across. */
  float patches(vec2 p) {
    vec2 at = floor(p), f = p - at;
    f *= f * (3.0 - 2.0 * f);
    return mix(mix(hash(vec3(at, 1.0)), hash(vec3(at + vec2(1.0, 0.0), 1.0)), f.x),
               mix(hash(vec3(at + vec2(0.0, 1.0), 1.0)), hash(vec3(at + 1.0, 1.0)), f.x), f.y);
  }

  /** The light behind the panel at uv, 1 where it is even. */
  float backlight(vec2 uv) {
    float even = 1.0;
    if (u_uneven > 0.0) {
      // Broad patches with smaller ones over them, and one side brighter.
      vec2 p = uv * vec2(u_out.x / u_out.y, 1.0);
      float patchy = 0.65 * patches(p * 2.0) + 0.35 * patches(p * 5.0 + 17.0);
      even += u_uneven * (patchy - 0.5 + 0.4 * (uv.x - 0.5));
    }
    float ends = min(uv.x, 1.0 - uv.x);
    if (u_edgeLight >= 0.0) {
      // Two lamps up each end, whose light spreads as it goes in.
      vec2 y = (uv.y - vec2(0.25, 0.78)) / 0.15;
      vec2 at = exp(-y * y);
      float lamp = exp(-ends / 0.045) * (0.2 + 0.8 * (at.x + at.y)) + 0.1 * exp(-ends / 0.25);
      return even * (1.0 + 2.2 * u_edgeLight * lamp);
    }
    // The frame stands above the glass and keeps the light off its edges.
    float rim = min(ends * u_out.x / u_out.y, min(uv.y, 1.0 - uv.y));
    return even * (1.0 + 0.9 * u_edgeLight * exp(-rim / 0.045));
  }

  void main() {
    vec2 uv = vec2(gl_FragCoord.x, u_out.y - gl_FragCoord.y) / u_out;
    vec3 c = clamp(imageAt(uv.x, uv.y * u_rows), 0.0, 1.0);
    if (u_viewAngle > 0.0) {
      // The top is seen from below, which darkens it, and the bottom from
      // above, where even black lets light by.
      float down = 2.0 * uv.y - 1.0;
      c = pow(c, vec3(exp2(-1.2 * u_viewAngle * down)));
      c = mix(c, vec3(1.0), 0.12 * u_viewAngle * max(down, 0.0) * max(down, 0.0));
    }
    if (u_mono) c = inked(c.g, uv);
    else if (u_strength > 0.0) c = pixels(c, uv);
    // The reflector's texture, which stays where it is.
    float grain = 1.0 + u_grain * (hash(vec3(gl_FragCoord.xy, 0.0)) - 0.5);
    c = min(c * u_white * u_drive * backlight(uv) * grain, 1.0);
    // The backlight gets round the edges more than through the middle.
    vec2 mid = uv - 0.5;
    c += u_leak * u_drive * (0.6 + 1.6 * dot(mid, mid)) * vec3(0.86, 0.93, 1.0);
    c *= attributeCells(uv);
    c = toDisplay(clamp(c, 0.0, 1.0));
    if (u_dither) c += (hash(vec3(gl_FragCoord.xy, mod(u_frame, 61.0))) - 0.5) / 255.0;
    o_color = vec4(c, 1.0);
  }
`;
