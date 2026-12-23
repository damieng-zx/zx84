/**
 * Depixelize: pixels in, smooth outlines out, at any scale.
 *
 * Our own implementation, for the GPU, of the method in "Depixelizing Pixel
 * Art" (Johannes Kopf and Dani Lischinski, SIGGRAPH 2011). It draws no pixels
 * from a table: it works out which pixels belong together, turns the edges
 * between those that do not into curves, and fills in the areas between.
 *
 *   links    which of its eight neighbours each pixel is like
 *   joints   at each corner where four pixels meet: which diagonal pair stays
 *            in touch, and which edges run on into each other there
 *   start    where the curves' control points begin, and which are true corners
 *   settle   moves them a little to take the staircases out (run repeatedly)
 *   fill     finds the area each output pixel is in, and colours it
 *
 * Where it departs from the paper:
 *   - The paper moves points at random and keeps what helps. A still picture
 *     must not shimmer, so here the moves are fixed and shrink as they go.
 *     Points two along a curve are never moved in the same pass.
 *   - How much a curve bends is measured exactly: over one piece of a quadratic
 *     B-spline it is the angle between the lines to its neighbouring points.
 *   - Where two long straight edges meet the corner is left square, which the
 *     paper suggests but does not do. Its own corner patterns are not used.
 *   - A checkerboard is shading, not lines that cross, so its squares are left.
 *   - A point is drawn in from its corner only on a slope. Otherwise a lone
 *     pixel would shrink to a quarter of its size, and stars and dots with it.
 *   - Colours blend over a smaller area, and curves are anti-aliased.
 *
 * Coordinates are the machine's pixels, y down. Corner (x, y) is the top left
 * of pixel (x, y), so there is one more corner than pixels each way.
 */

import { FRAG_HEAD } from '@/display/shaders/common.ts';
import { INT_HEAD, PICTURE } from '@/display/shaders/picture.ts';

/** The picture, and when two of its colours are taken to be alike. */
const PIXELS = PICTURE + `
  vec3 yuv(vec3 c) {
    return vec3(dot(c, vec3(0.299, 0.587, 0.114)),
                dot(c, vec3(-0.169, -0.331, 0.5)),
                dot(c, vec3(0.5, -0.419, -0.081)));
  }
  bool alike(vec3 a, vec3 b) {
    return all(lessThanEqual(abs(yuv(a) - yuv(b)), vec3(48.5, 7.5, 6.5) / 255.0));
  }
`;

/** Corners, the edges (legs) that leave them, and their control points.
 *
 *  Legs are bits: 1 up, 2 right, 4 down, 8 left. A corner has one point, or
 *  two when a diagonal pair of pixels stays in touch across it. */
const CORNERS = `
  uniform usampler2D u_joints;   // pair kept, visible legs, legs that run on
  const int APART = 0, FALLING = 1, RISING = 2;   // the pair kept in touch

  uvec4 joint(ivec2 c) { return texelFetch(u_joints, c, 0); }
  bool inside(ivec2 c) { return all(greaterThanEqual(c, ivec2(0))) && all(lessThan(c, textureSize(u_joints, 0))); }
  ivec2 along(int leg) {
    return leg == 1 ? ivec2(0, -1) : leg == 2 ? ivec2(1, 0) : leg == 4 ? ivec2(0, 1) : ivec2(-1, 0);
  }
  int back(int leg) { return leg < 4 ? leg << 2 : leg >> 2; }
  int legsOf(int kept, int node) {
    if (kept == APART) return node == 0 ? 15 : 0;
    if (kept == FALLING) return node == 0 ? 3 : 12;
    return node == 0 ? 9 : 6;
  }
  int nodeWith(int kept, int leg) { return (legsOf(kept, 0) & leg) != 0 ? 0 : 1; }
  int lowest(int legs) { return legs & -legs; }
`;

const POINTS = `
  uniform isampler2D u_points;   // xy, zw: the two points, from the corner
  const float UNIT = 4096.0;

  vec2 pointOf(ivec4 both, int node) { return vec2((node == 0 ? both.xy : both.zw) >> 1) / UNIT; }
  bool isSquare(ivec4 both, int node) { return ((node == 0 ? both.x : both.z) & 1) != 0; }
  ivec2 pack(vec2 p, bool square) { return ivec2(round(p * UNIT)) * 2 + ivec2(square ? 1 : 0, 0); }

  /** The point at the far end of a leg. Off the picture, the edge runs on. */
  vec2 far(ivec2 c, int leg, out ivec2 at, out int node) {
    at = c + along(leg);
    node = 0;
    if (!inside(at)) return vec2(at);
    node = nodeWith(int(joint(at).r), back(leg));
    return vec2(at) + pointOf(texelFetch(u_points, at, 0), node);
  }
`;

/** Links are bits, clockwise from the right: → ↘ ↓ ↙ ← ↖ ↑ ↗ */
export const FRAG_LINKS = INT_HEAD + PIXELS + `
  out uvec4 o_links;

  void main() {
    ivec2 at = ivec2(gl_FragCoord.xy);
    vec3 c[9];
    bool like[9];
    for (int i = 0; i < 9; i++) {
      ivec2 p = at + ivec2(i % 3, i / 3) - 1;
      c[i] = pixel(p);
      like[i] = p == clamp(p, ivec2(0), u_size - 1) && alike(c[4], c[i]);
    }
    uint links = 0u;
    if (like[5]) links |= 1u;
    if (like[7]) links |= 4u;
    if (like[3]) links |= 16u;
    if (like[1]) links |= 64u;
    // Four pixels all alike are one area: the diagonals add nothing.
    if (like[8] && !(like[5] && like[7] && alike(c[5], c[8]) && alike(c[7], c[8]) && alike(c[5], c[7]))) links |= 2u;
    if (like[6] && !(like[3] && like[7] && alike(c[3], c[6]) && alike(c[7], c[6]) && alike(c[3], c[7]))) links |= 8u;
    if (like[0] && !(like[3] && like[1] && alike(c[3], c[0]) && alike(c[1], c[0]) && alike(c[3], c[1]))) links |= 32u;
    if (like[2] && !(like[5] && like[1] && alike(c[5], c[2]) && alike(c[1], c[2]) && alike(c[5], c[1]))) links |= 128u;
    o_links = uvec4(links, 0u, 0u, 0u);
  }
`;

export const FRAG_JOINTS = INT_HEAD + PIXELS + `
  uniform usampler2D u_links;
  out uvec4 o_joint;

  const int LONGEST = 64;        // steps a line is followed each way
  const int ISLAND = 5;          // votes against cutting a pixel off

  uint links(ivec2 p) {
    return p == clamp(p, ivec2(0), u_size - 1) ? texelFetch(u_links, p, 0).r : 0u;
  }
  ivec2 step8(int d) {
    return ivec2(d == 0 || d == 1 || d == 7 ? 1 : d >= 3 && d <= 5 ? -1 : 0,
                 d >= 1 && d <= 3 ? 1 : d >= 5 ? -1 : 0);
  }

  /** Steps from p along a line of pixels with no branches, away from \`from\`. */
  int follow(ivec2 p, int from, ivec2 stop, out bool looped) {
    int n = 0;
    looped = false;
    while (n < LONGEST) {
      uint l = links(p);
      uint rest = l & (l - 1u);
      if (rest == 0u || (rest & (rest - 1u)) != 0u) break;   // not exactly two
      int d = int(log2(float(l & ~(1u << uint(from)))) + 0.5);
      p += step8(d);
      from = (d + 4) & 7;
      n++;
      looped = p == stop;
      if (looped) break;
    }
    return n;
  }
  int lineLength(ivec2 a, ivec2 b, int ab) {
    bool looped;
    int n = follow(b, (ab + 4) & 7, a, looped);
    return 1 + n + (looped ? 0 : follow(a, ab, b, looped));
  }

  // The 8 by 8 pixels round the corner, a bit each.
  uvec2 shl(uvec2 v, uint n) { return uvec2(v.x << n, (v.y << n) | (v.x >> (32u - n))); }
  uvec2 shr(uvec2 v, uint n) { return uvec2((v.x >> n) | (v.y << (32u - n)), v.y >> n); }
  uvec2 bit(ivec2 p) {
    uint i = uint(p.y * 8 + p.x);
    return i < 32u ? uvec2(1u << i, 0u) : uvec2(0u, 1u << (i - 32u));
  }
  int count(uint v) {
    v = v - ((v >> 1) & 0x55555555u);
    v = (v & 0x33333333u) + ((v >> 2) & 0x33333333u);
    return int((((v + (v >> 4)) & 0x0F0F0F0Fu) * 0x01010101u) >> 24);
  }
  int areaSize(uvec2 area, uvec2 e, uvec2 se, uvec2 s, uvec2 sw) {
    for (int i = 0; i < 64; i++) {
      uvec2 next = area
        | shl(area & e, 1u) | (shr(area, 1u) & e)
        | shl(area & se, 9u) | (shr(area, 9u) & se)
        | shl(area & s, 8u) | (shr(area, 8u) & s)
        | shl(area & sw, 7u) | (shr(area, 7u) & sw);
      if (next == area) break;
      area = next;
    }
    return count(area.x) + count(area.y);
  }
  bool isEnd(ivec2 p) { uint l = links(p); return (l & (l - 1u)) == 0u; }

  bool crossed(ivec2 c) { return (links(c - 1) & 2u) != 0u && (links(c - ivec2(0, 1)) & 8u) != 0u; }
  /** A crossing between two more. The middle of an X has others next to it
   *  too, but round a corner from each other. */
  bool checkered(ivec2 c) {
    return (crossed(c - ivec2(1, 0)) && crossed(c + ivec2(1, 0)))
        || (crossed(c - ivec2(0, 1)) && crossed(c + ivec2(0, 1)));
  }

  /** Above 0 keeps the falling pair in touch, below 0 the rising one. */
  int votes(ivec2 c) {
    ivec2 nw = c - 1, se = c, ne = c - ivec2(0, 1), sw = c - ivec2(1, 0);
    // A long line is more likely meant than a short one.
    int v = lineLength(nw, se, 1) - lineLength(ne, sw, 3);
    // Of two areas, the one with less of it is the one in front.
    uvec2 e = uvec2(0u), d = uvec2(0u), s = uvec2(0u), a = uvec2(0u);
    for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) {
      uint l = links(c + ivec2(x, y) - 4);
      uvec2 b = bit(ivec2(x, y));
      if (x < 7 && (l & 1u) != 0u) e |= b;
      if (x < 7 && (l & 2u) != 0u) d |= b;
      if ((l & 4u) != 0u) s |= b;
      if (x > 0 && (l & 8u) != 0u) a |= b;
    }
    v += areaSize(bit(ivec2(4, 3)), e, d, s, a) - areaSize(bit(ivec2(3, 3)), e, d, s, a);
    // Do not cut off a lone pixel.
    if (isEnd(nw) || isEnd(se)) v += ISLAND;
    if (isEnd(ne) || isEnd(sw)) v -= ISLAND;
    return v;
  }

  void main() {
    ivec2 c = ivec2(gl_FragCoord.xy);
    vec3 nw = pixel(c - 1), ne = pixel(c - ivec2(0, 1)), sw = pixel(c - ivec2(1, 0)), se = pixel(c);
    int legs = (alike(nw, ne) ? 0 : 1) | (alike(ne, se) ? 0 : 2) | (alike(sw, se) ? 0 : 4) | (alike(nw, sw) ? 0 : 8);
    o_joint = uvec4(0u);
    if (legs == 0) return;

    bool falling = (links(c - 1) & 2u) != 0u, rising = (links(c - ivec2(0, 1)) & 8u) != 0u;
    if (falling && rising) {
      int v = checkered(c) ? 0 : votes(c);
      falling = v > 0;
      rising = v < 0;
    }

    int on = 0;
    if (falling || rising) {
      int first = falling ? 3 : 9;
      if ((legs & first) == first) on |= first;
      if ((legs & (15 - first)) == 15 - first) on |= 15 - first;
    } else {
      int n = (legs & 1) + ((legs >> 1) & 1) + ((legs >> 2) & 1) + (legs >> 3);
      if (n == 2) on = legs;
      if (n == 3) {
        // Three edges: two run on and the third stops against them. That is the
        // faintest, if just one of them is faint, or else the odd one out.
        const float FAINT = 100.0 / 255.0;
        int faint = (distance(yuv(nw), yuv(ne)) <= FAINT ? 1 : 0) | (distance(yuv(ne), yuv(se)) <= FAINT ? 2 : 0)
                  | (distance(yuv(sw), yuv(se)) <= FAINT ? 4 : 0) | (distance(yuv(nw), yuv(sw)) <= FAINT ? 8 : 0);
        faint &= legs;
        bool one = faint != 0 && (faint & (faint - 1)) == 0;
        on = one ? legs & ~faint : (legs & 5) == 5 ? 5 : 10;
      }
    }
    o_joint = uvec4(falling ? 1u : rising ? 2u : 0u, uint(legs), uint(on), 0u);
  }
`;

export const FRAG_START = INT_HEAD + CORNERS + POINTS + `
  out ivec4 o_points;

  /** Pixels an edge runs straight for, up to 3. */
  int straight(ivec2 c, int leg) {
    for (int i = 1; i < 3; i++) {
      c += along(leg);
      if (!inside(c)) return 3;
      uvec4 j = joint(c);
      int through = leg | back(leg);
      if (int(j.r) != APART || int(j.b) != through) return i;
    }
    return 3;
  }

  int turning(ivec2 a, ivec2 b) { return a.x * b.y - a.y * b.x; }

  /** Whether the edge along a leg soon turns back the other way: a slope. */
  bool stepped(ivec2 c, int leg, int from) {
    ivec2 d = along(leg);
    int here = turning(-along(from), d);
    for (int i = 0; i < 2; i++) {
      c += d;
      if (!inside(c)) return false;
      uvec4 j = joint(c);
      int pair = legsOf(int(j.r), nodeWith(int(j.r), back(leg))) & int(j.b);
      if ((pair & back(leg)) == 0) return false;
      int there = turning(d, along(pair & ~back(leg)));
      if (there != 0) return here * there < 0;
    }
    return false;
  }

  void main() {
    ivec2 c = ivec2(gl_FragCoord.xy);
    uvec4 j = joint(c);
    int kept = int(j.r), on = int(j.b);
    o_points = ivec4(0);
    if (j.g == 0u) return;
    for (int node = 0; node < 2; node++) {
      int pair = legsOf(kept, node) & on;
      // Out of the way of the pair in touch, by the paper's quarter pixel.
      vec2 p = kept == APART ? vec2(0.0) : (node == 0 ? 1.0 : -1.0) * vec2(kept == FALLING ? 0.25 : -0.25, -0.25);
      bool square = false;
      if (pair != 0 && pair != 5 && pair != 10) {
        int one = lowest(pair), two = pair - one;
        int a = straight(c, one), b = straight(c, two);
        square = min(a, b) >= 2 && max(a, b) >= 3;
        if (!stepped(c, one, two) && !stepped(c, two, one)) p = vec2(0.0);
      }
      ivec2 v = pack(square ? vec2(0.0) : p, square);
      if (node == 0) o_points.xy = v; else o_points.zw = v;
    }
  }
`;

export const FRAG_SETTLE = INT_HEAD + CORNERS + POINTS + `
  uniform isampler2D u_home;  // where the points began
  uniform int u_turn;        // the fifth of the corners that may move
  uniform float u_step;
  out ivec4 o_points;

  const float FURTHEST = 0.4;
  // Under half a pixel from the corner each way, so that no curve can pass the
  // middle of a pixel and hand it to the wrong side.
  const float SHORT_OF_MIDDLE = 0.4;

  float bend(vec2 a, vec2 b, vec2 c) {
    vec2 u = b - a, v = c - b;
    if (dot(u, u) < 1e-6 || dot(v, v) < 1e-6) return 0.0;
    return abs(atan(u.x * v.y - u.y * v.x, dot(u, v)));
  }

  /** The point along a leg, and the one past it if the curve goes on. */
  void reach(ivec2 c, int leg, out vec2 near, out vec2 past, out bool goesOn) {
    ivec2 at; int node;
    near = far(c, leg, at, node);
    past = near;
    goesOn = false;
    if (!inside(at)) return;
    uvec4 j = joint(at);
    int pair = legsOf(int(j.r), node) & int(j.b);
    if ((pair & back(leg)) == 0 || isSquare(texelFetch(u_points, at, 0), node)) return;
    ivec2 beyond; int other;
    past = far(at, pair & ~back(leg), beyond, other);
    goesOn = true;
  }

  void main() {
    ivec2 c = ivec2(gl_FragCoord.xy);
    ivec4 now = texelFetch(u_points, c, 0);
    o_points = now;
    uvec4 j = joint(c);
    if (j.b == 0u || (c.x + 2 * c.y) % 5 != u_turn) return;
    int kept = int(j.r);
    for (int node = 0; node < 2; node++) {
      int pair = legsOf(kept, node) & int(j.b);
      if (pair == 0 || isSquare(now, node)) continue;
      vec2 a, aa, b, bb;
      bool aOn, bOn;
      reach(c, lowest(pair), a, aa, aOn);
      reach(c, pair - lowest(pair), b, bb, bOn);
      vec2 home = pointOf(texelFetch(u_home, c, 0), node);
      vec2 here = pointOf(now, node), best = here;
      float least = 1e9;
      for (int i = 0; i < 9; i++) {
        float t = float(i) * 0.78539816;
        vec2 off = i == 8 ? vec2(0.0) : u_step * vec2(cos(t), sin(t));
        vec2 p = here + off, q = vec2(c) + p, moved = p - home;
        float m = dot(moved, moved);
        if (m > FURTHEST * FURTHEST || max(abs(p.x), abs(p.y)) > SHORT_OF_MIDDLE) continue;
        float e = bend(a, q, b) + (aOn ? bend(aa, a, q) : 0.0) + (bOn ? bend(q, b, bb) : 0.0) + m * m;
        // Staying put wins a tie, so nothing drifts along a straight edge.
        if (i == 8) e -= 1e-4;
        if (e < least) { least = e; best = p; }
      }
      ivec2 v = pack(best, false);
      if (node == 0) o_points.xy = v; else o_points.zw = v;
    }
  }
`;

export const FRAG_FILL = FRAG_HEAD + `
  precision highp usampler2D;
  precision highp isampler2D;
` + PIXELS + CORNERS + POINTS + `
  uniform vec4 u_view;       // shown part of the picture: x, y, width, height
  uniform vec2 u_out;
  // Always 9 and 8. As constants, compilers write the loops out in full and take
  // seconds over it.
  uniform int u_nine, u_lastLeg;

  // The curves nearby, in pieces: one for each leg of the nine nearest corners,
  // from half way along the leg to where it ends. The pixel's own four are not
  // enough, as a curve that has settled can cross into the next pixel.
  vec2 g_a[36], g_b[36], g_c[36];
  int g_count = 0;
  ivec2 g_at;
  vec3 g_near[9];
  bool g_blends = false;     // some neighbour is like this pixel, not the same

  void gather(vec2 p) {
    ivec2 first = ivec2(round(p)) - 1;
    for (int i = 0; i < u_nine; i++) {
      ivec2 c = first + ivec2(i % 3, i / 3);
      if (!inside(c)) continue;
      uvec4 j = joint(c);
      if (j.g == 0u) continue;
      ivec4 points = texelFetch(u_points, c, 0);
      for (int leg = 1; leg <= u_lastLeg; leg <<= 1) {
        if ((int(j.g) & leg) == 0) continue;
        int kept = int(j.r), node = nodeWith(kept, leg), pair = legsOf(kept, node) & int(j.b);
        ivec2 at; int other;
        vec2 q = vec2(c) + pointOf(points, node), m = 0.5 * (q + far(c, leg, at, other));
        vec2 end = q, by = 0.5 * (m + q);
        if (pair != 0 && !isSquare(points, node)) {
          // Half way round the curve through the corner.
          vec2 a = far(c, lowest(pair), at, other), b = far(c, pair - lowest(pair), at, other);
          end = 0.125 * (a + b) + 0.75 * q;
          if ((pair & leg) == 0) by = q;
        }
        g_a[g_count] = m; g_b[g_count] = by; g_c[g_count] = end;
        g_count++;
      }
    }
  }

  /** Whether nothing lies between two places. */
  bool sees(vec2 p, vec2 to) {
    vec2 d = to - p;
    float dd = dot(d, d);
    if (dd < 1e-8) return true;
    vec2 n = vec2(-d.y, d.x);
    for (int i = 0; i < g_count; i++) {
      vec2 a = g_a[i] - p, b = g_b[i] - p, c = g_c[i] - p;
      float na = dot(n, a), nb = dot(n, b), nc = dot(n, c);
      if ((na > 0.0 && nb > 0.0 && nc > 0.0) || (na < 0.0 && nb < 0.0 && nc < 0.0)) continue;
      float A = na - 2.0 * nb + nc, B = 2.0 * (nb - na), D = B * B - 4.0 * A * na;
      if (D < 0.0) continue;
      float q = -0.5 * (B + (B < 0.0 ? -1.0 : 1.0) * sqrt(D));
      vec2 t = vec2(abs(A) < 1e-6 ? 9.0 : q / A, abs(q) < 1e-9 ? 9.0 : na / q);
      for (int k = 0; k < 2; k++) {
        float s = k == 0 ? t.x : t.y;
        if (s < -1e-4 || s > 1.0001) continue;
        vec2 x = mix(mix(a, b, s), mix(b, c, s), s);
        float u = dot(x, d);
        if (u > 0.0 && u < dd) return false;
      }
    }
    return true;
  }

  /** The nearest place on any of the curves, if one is within half an output
   *  pixel, and how many output pixels away it is. */
  float nearest(vec2 p, vec2 scale, out vec2 found) {
    float least = 1e9;
    found = p;
    for (int i = 0; i < g_count; i++) {
      vec2 a = (g_a[i] - p) * scale, b = (g_b[i] - p) * scale, c = (g_c[i] - p) * scale;
      if (any(greaterThan(min(a, min(b, c)), vec2(0.5))) || any(lessThan(max(a, max(b, c)), vec2(-0.5)))) continue;
      vec2 u = b - a, v = a - 2.0 * b + c;
      float t = 0.0, d = 1e9;
      for (int k = 0; k <= 4; k++) {
        float s = float(k) * 0.25;
        vec2 x = a + 2.0 * s * u + s * s * v;
        if (dot(x, x) < d) { d = dot(x, x); t = s; }
      }
      for (int k = 0; k < 3; k++) {
        vec2 x = a + 2.0 * t * u + t * t * v, dx = 2.0 * (u + t * v);
        float slope = dot(dx, dx) + dot(x, 2.0 * v);
        if (slope > 1e-6) t = clamp(t - dot(x, dx) / slope, 0.0, 1.0);
      }
      vec2 x = a + 2.0 * t * u + t * t * v;
      if (dot(x, x) < least) { least = dot(x, x); found = p + x / scale; }
    }
    return sqrt(least);
  }

  vec2 middle(int i) { return vec2(g_at + ivec2(i % 3, i / 3) - 1) + 0.5; }

  /** Linear light at a place: its area's colour, blended with any like it. */
  vec3 colourAt(vec2 p) {
    // Which middles can be seen from here, this pixel's own first. That one is
    // enough unless a neighbour has a colour to blend in.
    int seen = 0, own = 4;
    float least = 1e9;
    for (int n = 0; n < u_nine; n++) {
      int i = n == 0 ? 4 : n <= 4 ? n - 1 : n;
      vec2 d = middle(i) - p;
      if (dot(d, d) > 4.0 || !sees(p, middle(i))) continue;
      seen |= 1 << i;
      if (n == 0 && !g_blends) return toLinear(g_near[4]);
      if ((seen & 16) == 0 && dot(d, d) < least) { least = dot(d, d); own = i; }
    }
    vec3 mine = g_near[own], sum = vec3(0.0);
    float total = 0.0;
    for (int i = 0; i < 9; i++) {
      vec3 c = g_near[i];
      vec2 d = middle(i) - p;
      float w = max(1.0 - dot(d, d) / 2.25, 0.0);
      if (w == 0.0 || (seen >> i & 1) == 0 || !alike(c, mine)) continue;
      sum += w * w * toLinear(c);
      total += w * w;
    }
    return total > 0.0 ? sum / total : toLinear(mine);
  }

  void main() {
    vec2 scale = u_out / u_view.zw;
    vec2 p = u_view.xy + vec2(gl_FragCoord.x, u_out.y - gl_FragCoord.y) / scale;
    g_at = ivec2(floor(p));
    bool plain = true;
    for (int i = 0; i < 9; i++) {
      g_near[i] = pixel(g_at + ivec2(i % 3, i / 3) - 1);
      if (g_near[i] != g_near[0]) plain = false;
    }
    if (plain) { o_color = vec4(g_near[4], 1.0); return; }

    for (int i = 0; i < 9; i++) {
      if (g_near[i] != g_near[4] && alike(g_near[i], g_near[4])) g_blends = true;
    }

    gather(p);
    vec2 edge;
    float d = nearest(p, scale, edge);
    vec3 light = vec3(0.0);
    // Within half an output pixel of an edge, some of each side.
    for (int side = 0; side < (d < 0.5 ? 2 : 1); side++) {
      vec2 off = (edge - p) * scale;
      off = d > 1e-3 ? off / d : vec2(0.0, 1.0);
      vec3 c = colourAt(side == 0 ? p : edge + 0.5 * off / scale);
      light = side == 0 ? c : mix(c, light, 0.5 + d);
    }
    o_color = vec4(toDisplay(light), 1.0);
  }
`;
