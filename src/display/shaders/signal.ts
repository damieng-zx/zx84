/**
 * The signal: emulator pixels in, light on the tube face out.
 *
 * Resamples each row to the output width and applies everything that happens
 * to the picture before the electron beam: the cable, the picture controls and
 * a monochrome tube's phosphor. The target is linear light stored as sRGB, one
 * row per source row, top row first.
 *
 * RGB is an area resample, so a pixel covering a whole number of output pixels
 * comes through exactly. The other three connections encode the row onto a
 * colour subcarrier and decode it again as a set would, so dot crawl, rainbows
 * on fine detail and smeared colour come out of the arithmetic instead of
 * being painted on. S-Video keeps brightness on its own wire.
 *
 * Times are in subcarrier cycles. How the pixels fall against the subcarrier
 * decides whether false colours stand still or crawl, and a machine that makes
 * both from one crystal says how (`ColourCarrier`). For the rest the pixel clock
 * is taken from the picture's geometry: with square pixels a 625-line picture is
 * sampled at 7.375 MHz and a 525-line one at 6.136 MHz, against subcarriers of
 * 4.434 and 3.580 MHz.
 */

import { FRAG_HEAD } from '@/display/shaders/common.ts';
import type { ColourCarrier } from '@/display/look.ts';
import { SHADES } from '@/display/shaders/shades.ts';

export const SIGNAL_CODES = { rgb: 0, svideo: 1, composite: 2, rf: 3 } as const;

/** Broadcast timing: the phase steps on each line, and here crawls slowly. */
export const PAL_CARRIER: ColourCarrier = { perPixel: 4.43361875 / 7.375, perLine: 0.75, perFrame: 0.013 };
export const NTSC_CARRIER: ColourCarrier = { perPixel: 3.579545 / 6.136, perLine: 0.5, perFrame: 0.013 };

export const FRAG_SIGNAL = FRAG_HEAD + SHADES + `
  uniform sampler2D u_src;
  uniform ivec4 u_view;          // displayed part of u_src: x, y, width, height
  uniform bool u_flip;           // u_src holds its bottom row first
  uniform float u_outWidth;
  uniform float u_squareWidth;   // source pixels as wide as a line is tall
  uniform float u_rowsPerLine;
  uniform int u_signal;
  uniform bool u_ntsc;
  uniform float u_cycles;        // subcarrier cycles in a square pixel
  uniform float u_lineStep;      // cycles its phase moves on from line to line
  uniform float u_phase;         // cycles into its phase at the top of the frame
  uniform float u_softness;
  uniform float u_noise;
  uniform float u_crossTalk;     // 1 is what comes of sharing a wire
  uniform float u_chromaNoise;
  uniform float u_ghost;         // strength of the aerial's reflection
  uniform float u_detune;        // -1 to 1: away from the sound carrier, or onto it
  uniform float u_frame;
  uniform float u_brightness;
  uniform float u_contrast;
  uniform float u_saturation;
  uniform float u_gamma;
  uniform bool u_invert;
  uniform bool u_mono;
  uniform vec3 u_phosphor;
  uniform vec2 u_cells;          // the machine's pixels, across and down
  uniform float u_rows;          // rows in the target

  const float TAU = 6.28318531;
  const vec3 LUMA = vec3(0.299, 0.587, 0.114);

  vec3 texel(int x, int y) {
    x = clamp(x, 0, u_view.z - 1);
    y = clamp(y, 0, u_view.w - 1);
    if (u_flip) y = u_view.w - 1 - y;
    return texelFetch(u_src, u_view.xy + ivec2(x, y), 0).rgb;
  }

  // Area of a unit gaussian to the left of z (logistic approximation).
  float cdf(float z) { return 0.5 + 0.5 * tanh(0.851 * z); }

  vec3 rgbRow(float pos, int y) {
    float foot = float(u_view.z) / u_outWidth;
    float spot = u_softness * 0.75 * u_squareWidth;
    vec3 sum = vec3(0.0);
    float total = 0.0;
    if (spot <= 0.0) {
      float a = pos - 0.5 * foot, b = pos + 0.5 * foot;
      int first = int(floor(a + 1e-3));
      for (int i = 0; i < 8; i++) {
        float x = float(first + i);
        float w = min(x + 1.0, b) - max(x, a);
        if (x >= b - 1e-3) break;
        sum += w * toLinear(texel(first + i, y));
        total += w;
      }
      return sum / total;
    }
    float sigma = sqrt(spot * spot + foot * foot / 12.0);
    int reach = min(int(ceil(sigma * 3.0)), 10);
    int mid = int(floor(pos));
    for (int i = -reach; i <= reach; i++) {
      float x = float(mid + i);
      float w = cdf((x + 1.0 - pos) / sigma) - cdf((x - pos) / sigma);
      sum += w * toLinear(texel(mid + i, y));
      total += w;
    }
    return sum / total;
  }

  vec3 toYuv(vec3 c) {
    float y = dot(c, LUMA);
    return vec3(y, 0.492 * (c.b - y), 0.877 * (c.r - y));
  }

  // Encode one row onto the subcarrier and decode it at pos. Returns the
  // brightness and the two colour differences, colour unaveraged.
  vec3 carrierRow(float pos, int y, bool wantLuma) {
    const float STEPS = 8.0;           // samples per cycle
    float cpp = u_cycles / u_squareWidth;
    float at = pos * cpp;
    float line = floor(float(y) / u_rowsPerLine);
    float offset = fract(line * u_lineStep + u_phase);
    float flip = !u_ntsc && mod(line, 2.0) > 0.5 ? -1.0 : 1.0;
    bool together = u_signal != ${SIGNAL_CODES.svideo};
    // Off tune one way, the top of the band goes: colour first, then detail.
    float lost = max(-u_detune, 0.0);
    float colour = (1.0 - smoothstep(0.15, 0.9, lost)) * (1.0 + 0.4 * max(u_detune, 0.0));
    // Widths of the two filters. The tuner narrows the brightness further.
    float sy = (together ? (u_signal == ${SIGNAL_CODES.rf} ? 0.24 + 0.35 * lost : 0.17) : 0.11) + u_softness * 0.3;
    float sc = 0.42;                   // about 1.4 MHz of colour
    float luma = 0.0, wl = 0.0, wc = 0.0;
    vec2 chroma = vec2(0.0), bias = vec2(0.0);
    float level = 0.0;
    for (int k = -12; k <= 12; k++) {
      float d = float(k) / STEPS;
      float t = at + d;
      int x = int(floor(t / cpp));
      vec3 c = toYuv(texel(x, y));
      float gl = exp(-0.5 * d * d / (sy * sy));
      float gc = exp(-0.5 * d * d / (sc * sc));
      wl += gl;
      wc += gc;
      if (together) {
        float phase = TAU * (t + offset);
        vec2 carrier = vec2(sin(phase), flip * cos(phase));
        float sub = dot(c.yz, carrier);
        luma += gl * (c.x + u_crossTalk * colour * sub);
        chroma += gc * (u_crossTalk * c.x + sub) * 2.0 * carrier;
        level += gc * c.x;
        bias += gc * 2.0 * carrier;
      } else {
        luma += gl * c.x;
        chroma += gc * c.yz;
      }
    }
    // A set's colour filter passes no steady level: plain grey has no colour.
    chroma -= u_crossTalk * level / wc * bias;
    chroma *= (together ? colour : 1.0) / wc;
    if (!wantLuma) return vec3(0.0, chroma);
    luma /= wl;
    if (together) {
      // Take the decoded colour back out of the brightness: the notch.
      float phase = TAU * (at + offset);
      float left = exp(-0.5 * TAU * TAU * sy * sy);
      luma -= u_crossTalk * left * dot(chroma, vec2(sin(phase), flip * cos(phase)));
    }
    if (u_signal == ${SIGNAL_CODES.rf}) {
      // A reflection in the aerial lead arrives a little late.
      float ghost = 0.0;
      for (int k = -2; k <= 2; k++) {
        ghost += toYuv(texel(int(floor((at - 5.0 + float(k) * 0.25) / cpp)), y)).x;
      }
      luma = mix(luma, ghost / 5.0, u_ghost);
      if (u_detune > 0.0) {
        // The other way, edges ring and the sound carrier gets in, beating
        // against the colour one as a fine slanting pattern.
        float around = 0.0;
        for (int k = -2; k <= 2; k++) around += toYuv(texel(int(floor((at + float(k) * 0.35) / cpp)), y)).x;
        float beat = u_ntsc ? 0.257 : 0.353;     // 0.92 of 3.58 MHz, 1.57 of 4.43
        luma += u_detune * 0.6 * (luma - around / 5.0)
              + u_detune * u_detune * 0.1 * sin(TAU * (at * beat + line * 0.31 + u_frame * 0.07));
      }
    }
    return vec3(luma, chroma);
  }

  // Noise in the colour comes out of the narrow filter as long smears.
  vec2 chromaGrain(float pos, float line) {
    float x = pos * u_cycles / u_squareWidth * 0.6 + hash(vec3(line, 7.0, 0.0));
    float when = mod(u_frame, 1021.0);
    vec2 a = vec2(hash(vec3(floor(x), line, when)), hash(vec3(floor(x), line, when + 1033.0)));
    vec2 b = vec2(hash(vec3(floor(x) + 1.0, line, when)), hash(vec3(floor(x) + 1.0, line, when + 1033.0)));
    return mix(a, b, smoothstep(0.0, 1.0, fract(x))) - 0.5;
  }

  vec3 carrierColour(float pos, int y) {
    vec3 yuv = carrierRow(pos, y, true);
    if (!u_ntsc) {
      // PAL sets average the colour of each line with the one before.
      int above = int(u_rowsPerLine + 0.5);
      yuv.yz = 0.5 * (yuv.yz + carrierRow(pos, y >= above ? y - above : y + above, false).yz);
    }
    if (u_chromaNoise > 0.0) {
      float line = floor(float(y) / u_rowsPerLine);
      vec2 grain = chromaGrain(pos, line);
      if (!u_ntsc) grain = 0.5 * (grain + chromaGrain(pos, line - 1.0));
      yuv.yz += grain * u_chromaNoise * 0.5;
    }
    float r = yuv.x + yuv.z / 0.877;
    float b = yuv.x + yuv.y / 0.492;
    return vec3(r, (yuv.x - 0.299 * r - 0.114 * b) / 0.587, b);
  }

  void main() {
    int row = int(gl_FragCoord.y);
    float pos = gl_FragCoord.x / u_outWidth * float(u_view.z);

    vec3 c = u_signal == ${SIGNAL_CODES.rgb}
      ? toDisplay(rgbRow(pos, row))
      : carrierColour(pos, row);

    if (u_noise > 0.0) {
      // Grain as wide as the amplifier lets through, a fresh set each frame.
      float x = pos / u_squareWidth * 1.4;
      float line = floor(float(row) / u_rowsPerLine);
      float a = hash(vec3(floor(x), line, mod(u_frame, 1021.0)));
      float b = hash(vec3(floor(x) + 1.0, line, mod(u_frame, 1021.0)));
      c += (mix(a, b, smoothstep(0.0, 1.0, fract(x))) - 0.5) * u_noise * 0.4;
    }

    c = mix(vec3(dot(c, LUMA)), c, u_saturation);
    c = (c - 0.5) * u_contrast + 0.5 + u_brightness;
    c = clamp(c, 0.0, 1.0);
    c = pow(c, vec3(1.0 / u_gamma));
    if (u_invert) c = 1.0 - c;
    if (u_mono) c = dot(c, LUMA) * u_phosphor;
    // A dot to each of the machine's pixels, however wide they are drawn.
    if (u_shades > 1.0) c = shaded(c, ivec2(gl_FragCoord.xy / vec2(u_outWidth, u_rows) * u_cells));

    // The target converts to sRGB on the way in.
    o_color = vec4(toLinear(c), 1.0);
  }
`;
