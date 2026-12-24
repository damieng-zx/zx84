/**
 * Contour — zx84's own upscaler, for pictures made of colour blocks.
 *
 * The Spectrum stores a shape as one bit a pixel, and colours it by blocks of
 * 8 by 8 with two colours each. Other upscalers see only the colours, so the
 * side of a block looks like an edge and shading done with dots looks like a
 * lot of small shapes. This one works back to the bits:
 *
 *   blocks   the darker and lighter colour of each block
 *   dots     pixels alone among the other colour, as shading is made of
 *   flat     each pixel as dark or light, and whether it is in shading
 *   slope    which way the edges run at each pixel
 *   grain    the same, taken over the pixels around
 *   output   each point is given to whichever of dark, light and shading the
 *            pixels near it make the best case for, looking further along an
 *            edge than across it. Shading is drawn as the average of its dots
 *
 * A pixel is always compared as it would look in the block asking, so a shape
 * runs on from block to block, while a block with two colours shows only those.
 */

import { INT_HEAD, PICTURE } from '@/display/shaders/picture.ts';

const COLORS = `
  int pack(vec3 c) {
    ivec3 v = ivec3(c * 255.0 + 0.5);
    return v.r << 16 | v.g << 8 | v.b;
  }
  vec3 unpack(int c) { return vec3(c >> 16 & 255, c >> 8 & 255, c & 255) / 255.0; }
  /** Between two colours by the light they give off, as dots are to the eye. */
  vec3 blend(vec3 a, vec3 b, float t) { return sqrt(mix(a * a, b * b, t)); }
  float apart(int a, int b) {
    vec3 d = unpack(a) - unpack(b);
    return dot(d * d, vec3(0.3, 0.59, 0.11));
  }
`;

/** A pixel: x and y are its block's darker and lighter colour, w its own, and z
 *  whether it is the lighter, with SHADE if it is a dot of some shading. */
const PIXELS = COLORS + `
  const int LIGHTER = 1, SHADE = 2, NO_BLOCK = 4;

  bool nearer(int c, int a, int b) { return apart(c, a) < apart(c, b); }

  /** The colour q would have in the block that p is in. */
  int seenFrom(ivec4 p, ivec4 q) {
    if (p.xy == q.xy || ((p.z | q.z) & NO_BLOCK) != 0) return q.w;
    if (p.x == p.y) {
      // One colour here: whichever of theirs is it, or most like it, is the same shape.
      if (q.x == q.y || q.x == p.x || q.y == p.x) return q.w;
      return nearer(q.x, p.x, q.y) == (q.w == q.x) ? p.x : q.w;
    }
    // Two that share their darker or lighter colour are the same shapes in
    // others. Else each is whichever it is most like.
    if (q.x != q.y && (q.x == p.x || q.y == p.y)) return q.w == q.x ? p.x : p.y;
    return nearer(q.w, p.x, p.y) ? p.x : p.y;
  }
`;

export const FRAG_BLOCKS = INT_HEAD + PICTURE + COLORS + `
  uniform ivec2 u_block;
  out ivec4 o_block;

  float light(int c) { return dot(unpack(c), vec3(0.3, 0.59, 0.11)); }

  /** The two colours in part of a block, or false if it has more. */
  bool pair(ivec2 from, ivec2 size, out ivec2 found) {
    found = ivec2(pack(pixel(from)));
    for (int i = 1; i < size.x * size.y; i++) {
      int c = pack(pixel(from + ivec2(i % size.x, i / size.x)));
      if (c == found.x || c == found.y) continue;
      if (found.x != found.y) return false;
      found.y = c;
    }
    if (light(found.x) > light(found.y)) found = found.yx;
    return true;
  }

  void main() {
    // One entry to a line of a block, as programs change the colours part way down.
    ivec2 at = ivec2(gl_FragCoord.xy) * ivec2(u_block.x, 1), top = at / u_block * u_block;
    ivec2 found;
    bool ok = pair(top, u_block, found) || pair(at, ivec2(u_block.x, 1), found);
    o_block = ivec4(found, ok ? 0 : 4, 0);
  }
`;

const RAW = PIXELS + `
  uniform isampler2D u_blocks;
  uniform ivec2 u_block;

  /** A pixel, before shading is looked for. */
  ivec4 raw(ivec2 p) {
    p = clamp(p, ivec2(0), u_size - 1);
    ivec4 b = texelFetch(u_blocks, ivec2(p.x / u_block.x, p.y), 0);
    int c = pack(pixel(p));
    b.w = c;
    if (b.z != NO_BLOCK && c != b.x) b.z = LIGHTER;
    return b;
  }
`;

export const FRAG_DOTS = INT_HEAD + PICTURE + RAW + `
  out uvec4 o_dots;

  void main() {
    ivec2 at = ivec2(gl_FragCoord.xy);
    ivec4 p = raw(at);
    #define SAME(x, y) (seenFrom(p, raw(at + ivec2(x, y))) == p.w)
    o_dots = uvec4(0u);
    if (SAME(-1, 0) || SAME(1, 0) || SAME(0, -1) || SAME(0, 1)) return;
    // Part of a thin diagonal line if it goes on to one side, or on to both.
    bvec4 corner = bvec4(SAME(-1, -1), SAME(1, -1), SAME(1, 1), SAME(-1, 1));
    int joined = int(corner.x) + int(corner.y) + int(corner.z) + int(corner.w);
    bool line = joined == 2 && corner.x == corner.z;
    o_dots.r = line ? 0u : joined == 1 ? 1u : 2u;
  }
`;

export const FRAG_FLAT = INT_HEAD + PICTURE + RAW + `
  uniform usampler2D u_dots;
  uniform int u_eleven;
  out ivec4 o_flat;

  int dot2(ivec2 p) {
    return p == clamp(p, ivec2(0), u_size - 1) ? int(texelFetch(u_dots, p, 0).r) : 0;
  }

  void main() {
    ivec2 at = ivec2(gl_FragCoord.xy);
    o_flat = raw(at);
    if ((o_flat.z & NO_BLOCK) != 0) return;
    // Among dots, and not just beside them: the side of a shape is no part of its shading.
    #define DOT(x, y) (dot2(at + ivec2(x, y)) > 0)
    int corners = int(DOT(-1, -1)) + int(DOT(1, -1)) + int(DOT(-1, 1)) + int(DOT(1, 1));
    if (!DOT(0, 0) && !(DOT(-1, 0) && DOT(1, 0)) && !(DOT(0, -1) && DOT(0, 1)) && corners < 3) return;
    // How thick they are, each counted 2. The thinnest shading, dots every other
    // pixel both ways, has at least 9 in 7 by 7. Thinner dots are shading too
    // where they run on from some that is thicker.
    int dots = 0;
    ivec4 sides = ivec4(0);
    for (int i = 0; i < u_eleven * u_eleven; i++) {
      ivec2 o = ivec2(i % u_eleven, i / u_eleven) - u_eleven / 2;
      int n = dot2(at + o);
      if (abs(o.x) <= 3 && abs(o.y) <= 3) dots += n;
      sides += n * ivec4(o.x <= 1, o.x >= -1, o.y <= 1, o.y >= -1) *
               ivec4(abs(o.y) <= 3, abs(o.y) <= 3, abs(o.x) <= 3, abs(o.x) <= 3);
    }
    int most = max(max(sides.x, sides.y), max(sides.z, sides.w));
    if (dots >= 18 || dots >= 10 && most >= 24) o_flat.z |= SHADE;
  }
`;

const FLAT = PIXELS + `
  uniform isampler2D u_flat;
  uniform ivec2 u_size;
  ivec4 flatAt(ivec2 p) { return texelFetch(u_flat, clamp(p, ivec2(0), u_size - 1), 0); }
`;

export const FRAG_SLOPE = INT_HEAD + FLAT + `
  uniform int u_three;
  out ivec4 o_slope;

  void main() {
    ivec2 at = ivec2(gl_FragCoord.xy);
    ivec4 p = flatAt(at);
    vec3 v[9];
    for (int i = 0; i < u_three * u_three; i++) {
      ivec2 to = at + ivec2(i % u_three, i / u_three) - 1;
      ivec4 q = flatAt(to);
      v[i] = unpack(seenFrom(p, q));
      if ((q.z & SHADE) == 0) continue;
      vec3 sum = vec3(0.0);
      float all = 0.0;
      for (int j = 0; j < u_three * u_three; j++) {
        ivec2 o = ivec2(j % u_three, j / u_three) - 1;
        ivec4 r = flatAt(to + o);
        float w = (r.z & SHADE) == 0 ? 0.0 : 1.0 / float(1 << (o.x * o.x + o.y * o.y));
        sum += w * unpack(seenFrom(p, r));
        all += w;
      }
      v[i] = sum / all;
    }
    vec3 nw = v[0], n = v[1], ne = v[2], w = v[3], e = v[5], sw = v[6], s = v[7], se = v[8];
    vec3 dx = (3.0 * (ne - nw + se - sw) + 10.0 * (e - w)) / 16.0;
    vec3 dy = (3.0 * (sw - nw + se - ne) + 10.0 * (s - n)) / 16.0;
    o_slope = ivec4(round(vec4(dot(dx, dx), dot(dx, dy), dot(dy, dy), 0.0) * 8000.0));
  }
`;

export const FRAG_GRAIN = INT_HEAD + `
  uniform isampler2D u_slope;
  uniform ivec2 u_size;
  uniform int u_seven;
  out ivec4 o_grain;

  void main() {
    ivec2 at = ivec2(gl_FragCoord.xy);
    vec3 sum = vec3(0.0);
    float all = 0.0;
    for (int i = 0; i < u_seven * u_seven; i++) {
      ivec2 o = ivec2(i % u_seven, i / u_seven) - u_seven / 2;
      float w = exp(-float(o.x * o.x + o.y * o.y) / GRAIN_SPREAD);
      sum += w * vec3(texelFetch(u_slope, clamp(at + o, ivec2(0), u_size - 1), 0).xyz);
      all += w;
    }
    o_grain = ivec4(round(vec4(sum / all, 0.0)));
  }
`.replace('GRAIN_SPREAD', '4.0');

export const FRAG_CONTOUR = INT_HEAD + FLAT + `
  uniform isampler2D u_grain;
  uniform vec4 u_view;      // part of the picture drawn, in pixels
  uniform vec2 u_out;       // size drawn at
  uniform int u_six;
  out vec4 o_color;

  // How far a pixel's say reaches, in pixels: across an edge, and along a clear one.
  const float ACROSS = 0.45, ALONG = 1.7;
  // How much the scarcer of two colours is favoured, which keeps thin lines and corners.
  const float SCARCE = 0.45;

  // How far shading is averaged over: enough for its dots not to show.
  const float SHADE_REACH = 1.2;
  const int SHADED = -1;

  vec3 grainAt(ivec2 p) { return vec3(texelFetch(u_grain, clamp(p, ivec2(0), u_size - 1), 0).xyz); }
  int kind(ivec4 here, ivec4 p) { return (p.z & SHADE) != 0 ? SHADED : seenFrom(here, p); }

  void main() {
    vec2 at = u_view.xy + vec2(gl_FragCoord.x, u_out.y - gl_FragCoord.y) / u_out * u_view.zw;
    ivec4 here = flatAt(ivec2(floor(at)));
    ivec2 near = ivec2(floor(at - 0.5));
    vec2 f = at - 0.5 - vec2(near);

    // The two axes of what a pixel's distance counts for.
    vec3 g = mix(mix(grainAt(near), grainAt(near + ivec2(1, 0)), f.x),
                 mix(grainAt(near + ivec2(0, 1)), grainAt(near + 1), f.x), f.y);
    vec2 twice = vec2(g.x - g.z, 2.0 * g.y);
    float size = length(twice), clear = size / (g.x + g.z + 40.0);
    // Direction across the edge, as cos and sin of twice its angle.
    twice = size > 0.0 ? twice / size : vec2(1.0, 0.0);
    float along = mix(ACROSS, ALONG, clear * clear);
    float a = 0.5 / (ACROSS * ACROSS), b = 0.5 / (along * along);
    // distance^2 = x*x*k.x + 2*x*y*k.y + y*y*k.z
    vec3 k = vec3(a + b + (a - b) * twice.x, (a - b) * twice.y, a + b - (a - b) * twice.x) * 0.5;

    // What the four pixels nearest are, and the case for each.
    ivec4 kinds = ivec4(kind(here, flatAt(near)), kind(here, flatAt(near + ivec2(1, 0))),
                        kind(here, flatAt(near + ivec2(0, 1))), kind(here, flatAt(near + 1)));
    if (kinds == kinds.yzwx && kinds.x != SHADED) { o_color = vec4(unpack(kinds.x), 1.0); return; }
    vec4 votes = vec4(0.0), around = vec4(0.0), dx = vec4(0.0), dy = vec4(0.0), shade = vec4(0.0);
    for (int i = 0; i < u_six * u_six; i++) {
      ivec2 to = near - 2 + ivec2(i % u_six, i / u_six);
      vec2 d = vec2(to) + 0.5 - at;
      ivec4 p = flatAt(to);
      int color = seenFrom(here, p);
      if ((p.z & SHADE) != 0) {
        vec3 c = unpack(color);
        shade += vec4(c * c, 1.0) * exp(-dot(d, d) / (2.0 * SHADE_REACH * SHADE_REACH));
        color = SHADED;
      }
      vec4 same = vec4(equal(kinds, ivec4(color)));
      float w = exp(-(d.x * d.x * k.x + 2.0 * d.x * d.y * k.y + d.y * d.y * k.z));
      votes += same * w;
      dx += same * w * 2.0 * (d.x * k.x + d.y * k.y);
      dy += same * w * 2.0 * (d.x * k.y + d.y * k.z);
      around += same * exp(-dot(d, d) / 3.0);
    }
    vec4 say = log(votes) - SCARCE * log(around);

    int best = 0;
    for (int i = 1; i < 4; i++) if (say[i] > say[best]) best = i;
    int next = -1;
    for (int i = 0; i < 4; i++) {
      if (kinds[i] != kinds[best] && (next < 0 || say[i] > say[next])) next = i;
    }
    vec3 shading = sqrt(shade.rgb / max(shade.a, 1e-6));
    vec3 color = kinds[best] == SHADED ? shading : unpack(kinds[best]);
    if (next >= 0) {
      // Soften the edge over one pixel of the output: how far off it is, from how
      // fast the case changes.
      vec2 rate = vec2(dx[best] / votes[best] - dx[next] / votes[next],
                       dy[best] / votes[best] - dy[next] / votes[next]);
      float off = (say[best] - say[next]) / max(length(rate), 1e-3);
      float share = clamp(0.5 + off * u_out.y / u_view.w, 0.5, 1.0);
      color = blend(kinds[next] == SHADED ? shading : unpack(kinds[next]), color, share);
    }
    o_color = vec4(color, 1.0);
  }
`;
