/**
 * The tube: the beam drawing its lines through the mask, seen through the
 * glass.
 *
 * All in linear light, and built to keep the picture's brightness. Each line
 * is a beam whose profile always holds the same energy, integrated over the
 * output pixel so it cannot alias. A bright spot is wider than a dim one, as on
 * a real tube, which is also what keeps its peak within what the display can
 * show. The mask concentrates each colour onto its phosphors mostly within the
 * headroom above that colour. So nothing here needs a brightness fudge
 * afterwards, and white does not clip.
 */

import { FRAG_HEAD } from '@/display/shaders/common.ts';
import { MASK_APERTURE, MASK_ATTR, MASK_LCD, TUBE_CYLINDRICAL } from '@/display/look.ts';

export const FRAG_TUBE = FRAG_HEAD + `
  uniform sampler2D u_image;     // the phosphor face, top row first
  uniform sampler2D u_glowTex;
  uniform sampler2D u_maskTex;
  uniform vec2 u_out;            // output size in pixels
  uniform float u_rows;          // rows in u_image
  uniform float u_lines;         // scanlines in the picture
  uniform vec2 u_cells;          // emulator pixels shown, across and down
  uniform vec3 u_white;          // white point
  uniform float u_drive;         // light output
  uniform float u_black;         // room light off the tube face
  uniform float u_scanlines;
  uniform float u_softness;
  uniform int u_mask;
  uniform float u_maskStrength;
  uniform float u_maskMean;
  uniform float u_wires;
  uniform int u_wireCount;
  uniform vec2 u_maskSize;
  uniform float u_glow;
  uniform float u_convergence;
  uniform float u_roll;
  uniform float u_rollAt;        // how far down the rolling band is, 0 to 1
  uniform float u_curvature;
  uniform int u_tubeShape;
  uniform bool u_dither;
  uniform float u_frame;

  // Where on the picture the glass at uv shows. The middle of each edge stays
  // put and the corners draw in. A Trinitron is a slice of a cylinder: its top
  // and bottom bow and its sides are straight. Seen from a normal distance they
  // bow by about two hundredths of the height.
  vec2 bend(vec2 uv) {
    vec2 c = uv * 2.0 - 1.0;
    float k = u_curvature * 0.055;
    if (u_tubeShape == ${TUBE_CYLINDRICAL}) c.y *= 1.0 + u_curvature * 0.11 * c.x * c.x;
    else c *= 1.0 + k * vec2(c.y * c.y * 0.8, c.x * c.x);
    return c * 0.5 + 0.5;
  }

  vec3 fetchImage(float x, float row) {
    vec2 at = vec2(x, row / u_rows);
    if (u_convergence <= 0.0) return texture(u_image, at).rgb;
    // Red and blue land to either side of green, further out at the edges.
    float off = u_convergence * (0.15 + 1.6 * (x - 0.5) * (x - 0.5)) / u_out.x * u_out.y / u_lines;
    return vec3(texture(u_image, at - vec2(off, 0.0)).r,
                texture(u_image, at).g,
                texture(u_image, at + vec2(off, 0.0)).b);
  }

  // The image at a row position, blending two rows only within the output
  // pixel that straddles them (or wider, for a soft picture).
  vec3 imageAt(float x, float row) {
    float width = max(u_rows / u_out.y, u_softness * 1.4);
    float base = floor(row - 0.5) + 0.5;
    float t = clamp((row - base - 0.5) / width + 0.5, 0.0, 1.0);
    return fetchImage(x, base + t) * u_white;
  }

  vec3 cdf(vec3 z) { return 0.5 + 0.5 * tanh(0.851 * z); }

  vec3 beam(vec2 uv, vec2 flatUv) {
    float pxPerLine = u_out.y / u_lines;
    // With few pixels to a line, lines that follow the curve beat against the
    // pixel rows. There the beam keeps to the rows and only the picture bends.
    bool held = pxPerLine < 3.0;
    float linePos = (held ? flatUv.y : uv.y) * u_lines;
    float line = floor(linePos);
    float f = linePos - line;
    // Two pixels to a line: put one on the beam and one on the gap.
    if (abs(pxPerLine - 2.0) < 0.01) f += 0.25;
    float half_ = 0.5 / pxPerLine;
    float tight = mix(0.4, 0.19, u_scanlines) + u_softness * 0.15;
    float rowsPerLine = u_rows / u_lines;
    float inset = min(0.5, 0.5 * rowsPerLine);
    // Hold a little back so the brightest lines still show their edges.
    float drive = 1.0 - 0.2 * u_scanlines;
    vec3 sum = vec3(0.0);
    vec3 plain = vec3(0.0);
    for (int i = -1; i <= 1; i++) {
      // Where line i's centre falls on the picture. A line held to the rows is
      // bent as a whole: were each pixel row bent by itself, a line and the gap
      // beside it would show different parts of the picture and tear it.
      float mid = line + float(i) + 0.5;
      if (held) mid = bend(vec2(flatUv.x, mid / u_lines)).y * u_lines;
      mid = clamp(mid, 0.5, u_lines - 0.5);
      // An upscaled or interlaced image has detail within the line: stay with
      // this pixel's own row where that lies inside line i.
      float row = clamp(uv.y * u_rows, (mid - 0.5) * rowsPerLine + inset, (mid + 0.5) * rowsPerLine - inset);
      vec3 c = imageAt(uv.x, row);
      if (i == 0) plain = held ? c : imageAt(uv.x, uv.y * u_rows);
      c *= drive;
      vec3 sigma = max(vec3(tight), 0.4 * c);
      float d = f - 0.5 - float(i);
      sum += c * (cdf((d + half_) / sigma) - cdf((d - half_) / sigma)) / (2.0 * half_);
    }
    // The lower half of the range fades the lines in over the plain rows: a
    // loose beam alone would blur each line into its neighbours.
    return mix(plain, sum, min(u_scanlines / 0.5, 1.0));
  }

  // Concentrate c onto a pattern of transmission m and mean mu, never passing
  // 1. The mean is kept for as much of the pattern as there is headroom for;
  // some of the rest is drawn anyway and paid for in brightness, or a bright
  // picture would hide the difference between one mask and another.
  vec3 through(vec3 c, vec3 m, float mu) {
    vec3 room = (1.0 / max(c, 1e-4) - 1.0) / (1.0 / mu - 1.0);
    vec3 s = min(vec3(u_maskStrength), mix(room, vec3(u_maskStrength), 0.4));
    vec3 peak = c * (1.0 + s * (1.0 / mu - 1.0));
    return c * (1.0 + s * (m / mu - 1.0)) / max(peak, 1.0);
  }

  // Share of the output pixel at p (in cells, w cells wide) clear of the gap
  // at each cell's far edge.
  float cellOpen(float p, float w, float gap) {
    float a = p - 0.5 * w, b = p + 0.5 * w;
    float open = (floor(b) - floor(a)) * (1.0 - gap)
               + min(fract(b), 1.0 - gap) - min(fract(a), 1.0 - gap);
    return open / w;
  }

  void main() {
    vec2 flatUv = vec2(gl_FragCoord.x, u_out.y - gl_FragCoord.y) / u_out;
    vec2 uv = flatUv;
    float glass = 1.0;
    if (u_curvature > 0.0) {
      uv = bend(flatUv);
      bool cylinder = u_tubeShape == ${TUBE_CYLINDRICAL};
      // The corners, softened over about a pixel and a half: round on an
      // ordinary tube, square on a Trinitron.
      vec2 size = vec2(u_out.x / u_out.y, 1.0);
      float r = cylinder ? 0.003 : 0.02 + 0.05 * u_curvature;
      vec2 q = abs(uv - 0.5) * size - 0.5 * size + r;
      float outside = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
      glass = 1.0 - smoothstep(-1.5 / u_out.y, 0.5 / u_out.y, outside);
      if (glass <= 0.0) { o_color = vec4(0.0, 0.0, 0.0, 1.0); return; }
      vec2 c = uv - 0.5;
      glass *= 1.0 - 0.45 * u_curvature * (cylinder ? c.x * c.x : dot(c, c));
    }

    vec3 c;
    if (u_scanlines > 0.0 && u_out.y > u_lines) {
      c = beam(uv, flatUv);
    } else {
      c = imageAt(uv.x, uv.y * u_rows);
    }

    if (u_mask == ${MASK_LCD} || u_mask == ${MASK_ATTR}) {
      const float GAP = 0.2;
      vec2 w = u_cells / u_out;
      float open = cellOpen(uv.x * u_cells.x, w.x, GAP) * cellOpen(uv.y * u_cells.y, w.y, GAP);
      c = through(c, vec3(open), (1.0 - GAP) * (1.0 - GAP));
      if (u_mask == ${MASK_ATTR}) {
        // Chequer the 8x8 attribute cells of a centred 256x192 screen.
        vec2 square = vec2(u_out.x / u_out.y * u_lines, u_lines);
        vec2 p = uv * square - 0.5 * (square - vec2(256.0, 192.0));
        if (all(greaterThanEqual(p, vec2(0.0))) && all(lessThan(p, vec2(256.0, 192.0)))) {
          vec2 cell = floor(p / 8.0);
          c *= mix(1.0, 0.3 + 0.7 * mod(cell.x + cell.y, 2.0), u_maskStrength);
        }
      }
    } else if (u_mask > 0) {
      vec3 m = texelFetch(u_maskTex, ivec2(mod(gl_FragCoord.xy, u_maskSize)), 0).rgb;
      c = through(min(c, 1.0), m, u_maskMean);
      if (u_mask == ${MASK_APERTURE}) {
        // The wires that steady the grille throw a faint shadow: one two
        // thirds of the way down, and on a big tube another at one third.
        float d = abs(uv.y - 2.0 / 3.0);
        if (u_wireCount > 1) d = min(d, abs(uv.y - 1.0 / 3.0));
        c *= 1.0 - u_wires * clamp(1.2 - d * u_out.y, 0.0, 1.0);
      }
    }

    if (u_glow > 0.0) c = mix(c, texture(u_glowTex, uv).rgb * u_white, u_glow * 0.35);
    // Driven hard, the brightest parts fill in and hide the mask.
    c = min(c * u_drive, 1.0);
    if (u_roll > 0.0) {
      // Brightest where the beam has just been, fading out above it. The rest
      // is dimmed, as there is no room to brighten a white picture.
      float above = fract(u_rollAt - uv.y);
      float band = max(exp(-6.0 * above), smoothstep(0.97, 1.0, above));
      c *= 1.0 - 0.35 * u_roll * (1.0 - band);
    }
    // The grey of an unlit tube face, slightly warm as living rooms are.
    c = c * glass + u_black * vec3(1.0, 0.97, 0.9) * min(glass, 1.0);
    c = toDisplay(clamp(c, 0.0, 1.0));
    // Break up the 8-bit steps the glow and shading would show in the dark.
    if (u_dither) c += (hash(vec3(gl_FragCoord.xy, mod(u_frame, 61.0))) - 0.5) / 255.0;
    o_color = vec4(c, 1.0);
  }
`;
