/**
 * ScaleFX — edge interpolation for pixel art, 3x.
 *
 * Ported from ScaleFX by Sp00kyFox (2017-03-01), in libretro/slang-shaders
 * (`edge-smoothing/scalefx`). MIT:
 *
 *   Copyright (c) 2016 Sp00kyFox - ScaleFX@web.de
 *
 * See THIRD_PARTY.md. It follows edges up to six pixels long and only ever uses
 * colours that are in the picture. Its options are fixed at their defaults
 * (threshold 0.5, AA and corner filters on).
 *
 *   metric    how far each pixel's colour is from its neighbours'
 *   strength  how strong a case each of its corners has for being cut
 *   resolve   settles corners that meet, and which way the edges there run
 *   tags      how long each edge is, so where each part of a block gets its colour
 *   output    fetches those colours
 *
 * Adapted for this renderer: the original keeps its tables in floating-point
 * textures, which WebGL2 may not be able to draw to. Here the fractions are kept
 * exactly, as the bits of whole numbers, and flags and tags as whole numbers.
 */

import { BLOCKS, INT_HEAD, PICTURE } from '@/display/shaders/picture.ts';

/** Entries off the edge are 0, which is what a border of the same colour gives. */
const TABLE = `
  uvec4 entry(usampler2D t, ivec2 p) {
    return p == clamp(p, ivec2(0), textureSize(t, 0) - 1) ? texelFetch(t, p, 0) : uvec4(0u);
  }
`;

export const FRAG_METRIC = INT_HEAD + PICTURE + `
  out uvec4 o_metric;

  // Reference: http://www.compuphase.com/cmetric.htm
  float dist(vec3 a, vec3 b) {
    float r = 0.5 * (a.r + b.r);
    vec3 d = a - b;
    vec3 c = vec3(2.0 + r, 4.0, 3.0 - r);
    return sqrt(dot(c * d, d)) / 3.0;
  }

  void main() {
    /*  grid    metric
        A B C   x y z
          E F     o w   */
    ivec2 at = ivec2(gl_FragCoord.xy);
    vec3 A = pixel(at + ivec2(-1, -1)), B = pixel(at + ivec2(0, -1)), C = pixel(at + ivec2(1, -1));
    vec3 E = pixel(at), F = pixel(at + ivec2(1, 0));
    o_metric = floatBitsToUint(vec4(dist(E, A), dist(E, B), dist(E, C), dist(E, F)));
  }
`;

export const FRAG_STRENGTH = INT_HEAD + TABLE + `
  uniform usampler2D u_metric;
  out uvec4 o_strength;

  const float THRESHOLD = 0.5;

  float strength(float d, vec2 a, vec2 b) {
    float diff = a.x - a.y;
    float wght1 = max(THRESHOLD - d, 0.0) / THRESHOLD;
    float wght2 = clamp((1.0 - d) + (min(a.x, b.x) + a.x > min(a.y, b.y) + a.y ? diff : -diff), 0.0, 1.0);
    return (wght1 * wght2) * (a.x * a.y);
  }

  void main() {
    /*  grid    metric  corners
        A B     x y z   x y
        D E F     o w   w z
        G H I                   */
    ivec2 at = ivec2(gl_FragCoord.xy);
    #define M(x, y) uintBitsToFloat(entry(u_metric, at + ivec2(x, y)))
    vec4 A = M(-1, -1), B = M(0, -1);
    vec4 D = M(-1,  0), E = M(0,  0), F = M(1, 0);
    vec4 G = M(-1,  1), H = M(0,  1), I = M(1, 1);
    o_strength = floatBitsToUint(vec4(
      strength(D.z, vec2(D.w, E.y), vec2(A.w, D.y)),
      strength(F.x, vec2(E.w, E.y), vec2(B.w, F.y)),
      strength(H.z, vec2(E.w, H.y), vec2(H.w, I.y)),
      strength(H.x, vec2(D.w, H.y), vec2(G.w, G.y))));
  }
`;

export const FRAG_RESOLVE = INT_HEAD + TABLE + `
  uniform usampler2D u_metric;
  uniform usampler2D u_strength;
  out uvec4 o_edges;      // bits: 1 corner cut, 2 edge across, 4 edge down, 8 orientation

  vec4 lt(vec4 x, vec4 y) { return vec4(lessThan(x, y)); }
  vec4 gt(vec4 x, vec4 y) { return vec4(greaterThan(x, y)); }
  float gt(float x, float y) { return x > y ? 1.0 : 0.0; }

  // corner dominance at junctions
  vec4 dom(vec3 x, vec3 y, vec3 z, vec3 w) {
    return 2.0 * vec4(x.y, y.y, z.y, w.y) - (vec4(x.x, y.x, z.x, w.x) + vec4(x.z, y.z, z.z, w.z));
  }

  // necessary but not sufficient junction condition for orthogonal edges
  float clear(vec2 crn, vec2 a, vec2 b) {
    return crn.x >= max(min(a.x, a.y), min(b.x, b.y)) && crn.y >= max(min(a.x, b.y), min(b.x, a.y)) ? 1.0 : 0.0;
  }

  // majority vote for ambiguous dominance junctions
  vec4 vote(vec4 j) {
    vec4 none = vec4(0.0);
    return min(gt(j, none) * (vec4(lessThanEqual(j.yzwx, none)) * vec4(lessThanEqual(j.wxyz, none))
                              + gt(j + j.zwxy, j.yzwx + j.wxyz)), 1.0);
  }

  void main() {
    /*  grid    metric  corners
        A B C   x y z   x y
        D E F     o w   w z
        G H I                   */
    ivec2 at = ivec2(gl_FragCoord.xy);
    #define M(x, y) uintBitsToFloat(entry(u_metric, at + ivec2(x, y)))
    #define S(x, y) uintBitsToFloat(entry(u_strength, at + ivec2(x, y)))
    vec4 A = M(-1, -1), B = M(0, -1);
    vec4 D = M(-1,  0), E = M(0,  0), F = M(1, 0);
    vec4 G = M(-1,  1), H = M(0,  1), I = M(1, 1);
    vec4 As = S(-1, -1), Bs = S(0, -1), Cs = S(1, -1);
    vec4 Ds = S(-1,  0), Es = S(0,  0), Fs = S(1,  0);
    vec4 Gs = S(-1,  1), Hs = S(0,  1), Is = S(1,  1);

    // strength & dominance junctions
    vec4 jSx = vec4(As.z, Bs.w, Es.x, Ds.y), jx = vote(dom(As.yzw, Bs.zwx, Es.wxy, Ds.xyz));
    vec4 jSy = vec4(Bs.z, Cs.w, Fs.x, Es.y), jy = vote(dom(Bs.yzw, Cs.zwx, Fs.wxy, Es.xyz));
    vec4 jSz = vec4(Es.z, Fs.w, Is.x, Hs.y), jz = vote(dom(Es.yzw, Fs.zwx, Is.wxy, Hs.xyz));
    vec4 jSw = vec4(Ds.z, Es.w, Hs.x, Gs.y), jw = vote(dom(Ds.yzw, Es.zwx, Hs.wxy, Gs.xyz));

    // inject strength without creating new contradictions
    vec4 res;
    res.x = min(jx.z + (1.0 - jx.y) * (1.0 - jx.w) * gt(jSx.z, 0.0) * (jx.x + gt(jSx.x + jSx.z, jSx.y + jSx.w)), 1.0);
    res.y = min(jy.w + (1.0 - jy.z) * (1.0 - jy.x) * gt(jSy.w, 0.0) * (jy.y + gt(jSy.y + jSy.w, jSy.x + jSy.z)), 1.0);
    res.z = min(jz.x + (1.0 - jz.w) * (1.0 - jz.y) * gt(jSz.x, 0.0) * (jz.z + gt(jSz.x + jSz.z, jSz.y + jSz.w)), 1.0);
    res.w = min(jw.y + (1.0 - jw.x) * (1.0 - jw.z) * gt(jSw.y, 0.0) * (jw.w + gt(jSw.y + jSw.w, jSw.x + jSw.z)), 1.0);

    // single pixel & end of line detection
    res = min(res * (vec4(jx.z, jy.w, jz.x, jw.y) + (1.0 - res.wxyz * res.yzwx)), 1.0);

    vec4 clr = vec4(
      clear(vec2(D.z, E.x), vec2(D.w, E.y), vec2(A.w, D.y)),
      clear(vec2(F.x, E.z), vec2(E.w, E.y), vec2(B.w, F.y)),
      clear(vec2(H.z, I.x), vec2(E.w, H.y), vec2(H.w, I.y)),
      clear(vec2(H.x, G.z), vec2(D.w, H.y), vec2(G.w, G.y)));
    vec4 h = vec4(min(D.w, A.w), min(E.w, B.w), min(E.w, H.w), min(D.w, G.w));
    vec4 v = vec4(min(E.y, D.y), min(E.y, F.y), min(H.y, I.y), min(H.y, G.y));

    vec4 orien = gt(h + vec4(D.w, E.w, E.w, D.w), v + vec4(E.y, E.y, H.y, H.y));
    vec4 hori = lt(h, v) * clr;
    vec4 vert = gt(h, v) * clr;
    o_edges = uvec4(res + 2.0 * hori + 4.0 * vert + 8.0 * orien + 0.5);
  }
`;

export const FRAG_TAGS = INT_HEAD + TABLE + `
  uniform usampler2D u_edges;
  out uvec4 o_tags;       // each corner's source, and nine times each side's

  bvec4 corn(uvec4 x) { return notEqual(x & 1u, uvec4(0u)); }
  bvec4 hori(uvec4 x) { return notEqual(x & 2u, uvec4(0u)); }
  bvec4 vert(uvec4 x) { return notEqual(x & 4u, uvec4(0u)); }
  bvec4 orie(uvec4 x) { return notEqual(x & 8u, uvec4(0u)); }

  void main() {
    /*  grid     corners  mids
          B      x   y      x
        D E F             w   y
          H      w   z      z     */
    ivec2 at = ivec2(gl_FragCoord.xy);
    #define T(x, y) entry(u_edges, at + ivec2(x, y))
    uvec4 E = T(0, 0);
    uvec4 D = T(-1, 0), D0 = T(-2, 0), D1 = T(-3, 0);
    uvec4 F = T( 1, 0), F0 = T( 2, 0), F1 = T( 3, 0);
    uvec4 B = T(0, -1), B0 = T(0, -2), B1 = T(0, -3);
    uvec4 H = T(0,  1), H0 = T(0,  2), H1 = T(0,  3);

    bvec4 Ec = corn(E), Eh = hori(E), Ev = vert(E), Eo = orie(E);
    bvec4 Dc = corn(D), Dh = hori(D), Do = orie(D), D0c = corn(D0), D0h = hori(D0), D1h = hori(D1);
    bvec4 Fc = corn(F), Fh = hori(F), Fo = orie(F), F0c = corn(F0), F0h = hori(F0), F1h = hori(F1);
    bvec4 Bc = corn(B), Bv = vert(B), Bo = orie(B), B0c = corn(B0), B0v = vert(B0), B1v = vert(B1);
    bvec4 Hc = corn(H), Hv = vert(H), Ho = orie(H), H0c = corn(H0), H0v = vert(H0), H1v = vert(H1);

    // lvl1 corners are just Ec, with the corner filter on

    // lvl2 mid (left, right / up, down)
    bvec2 lvl2x = bvec2((Ec.x && Eh.y) && Dc.z, (Ec.y && Eh.x) && Fc.w);
    bvec2 lvl2y = bvec2((Ec.y && Ev.z) && Bc.w, (Ec.z && Ev.y) && Hc.x);
    bvec2 lvl2z = bvec2((Ec.w && Eh.z) && Dc.y, (Ec.z && Eh.w) && Fc.x);
    bvec2 lvl2w = bvec2((Ec.x && Ev.w) && Bc.z, (Ec.w && Ev.x) && Hc.y);

    // lvl3 corners (hori, vert)
    bvec2 lvl3x = bvec2(lvl2x.y && (Dh.y && Dh.x) && Fh.z, lvl2w.y && (Bv.w && Bv.x) && Hv.z);
    bvec2 lvl3y = bvec2(lvl2x.x && (Fh.x && Fh.y) && Dh.w, lvl2y.y && (Bv.z && Bv.y) && Hv.w);
    bvec2 lvl3z = bvec2(lvl2z.x && (Fh.w && Fh.z) && Dh.x, lvl2y.x && (Hv.y && Hv.z) && Bv.x);
    bvec2 lvl3w = bvec2(lvl2z.y && (Dh.z && Dh.w) && Fh.y, lvl2w.x && (Hv.x && Hv.w) && Bv.y);

    // lvl4 corners (hori, vert)
    bvec2 lvl4x = bvec2((Dc.x && Dh.y && Eh.x && Eh.y && Fh.x && Fh.y) && (D0c.z && D0h.w), (Bc.x && Bv.w && Ev.x && Ev.w && Hv.x && Hv.w) && (B0c.z && B0v.y));
    bvec2 lvl4y = bvec2((Fc.y && Fh.x && Eh.y && Eh.x && Dh.y && Dh.x) && (F0c.w && F0h.z), (Bc.y && Bv.z && Ev.y && Ev.z && Hv.y && Hv.z) && (B0c.w && B0v.x));
    bvec2 lvl4z = bvec2((Fc.z && Fh.w && Eh.z && Eh.w && Dh.z && Dh.w) && (F0c.x && F0h.y), (Hc.z && Hv.y && Ev.z && Ev.y && Bv.z && Bv.y) && (H0c.x && H0v.w));
    bvec2 lvl4w = bvec2((Dc.w && Dh.z && Eh.w && Eh.z && Fh.w && Fh.z) && (D0c.y && D0h.x), (Hc.w && Hv.x && Ev.w && Ev.x && Bv.w && Bv.x) && (H0c.y && H0v.z));

    // lvl5 mid (left, right / up, down)
    bvec2 lvl5x = bvec2(lvl4x.x && (F0h.x && F0h.y) && (D1h.z && D1h.w), lvl4y.x && (D0h.y && D0h.x) && (F1h.w && F1h.z));
    bvec2 lvl5y = bvec2(lvl4y.y && (H0v.y && H0v.z) && (B1v.w && B1v.x), lvl4z.y && (B0v.z && B0v.y) && (H1v.x && H1v.w));
    bvec2 lvl5z = bvec2(lvl4w.x && (F0h.w && F0h.z) && (D1h.y && D1h.x), lvl4z.x && (D0h.z && D0h.w) && (F1h.x && F1h.y));
    bvec2 lvl5w = bvec2(lvl4x.y && (H0v.x && H0v.w) && (B1v.z && B1v.y), lvl4w.y && (B0v.w && B0v.x) && (H1v.y && H1v.z));

    // lvl6 corners (hori, vert)
    bvec2 lvl6x = bvec2(lvl5x.y && (D1h.y && D1h.x), lvl5w.y && (B1v.w && B1v.x));
    bvec2 lvl6y = bvec2(lvl5x.x && (F1h.x && F1h.y), lvl5y.y && (B1v.z && B1v.y));
    bvec2 lvl6z = bvec2(lvl5z.x && (F1h.w && F1h.z), lvl5y.x && (H1v.y && H1v.z));
    bvec2 lvl6w = bvec2(lvl5z.y && (D1h.z && D1h.w), lvl5w.x && (H1v.x && H1v.w));

    // subpixels - 0 = E, 1 = D, 2 = D0, 3 = F, 4 = F0, 5 = B, 6 = B0, 7 = H, 8 = H0
    ivec4 crn;
    crn.x = (Ec.x && Eo.x || lvl3x.x && Eo.y || lvl4x.x && Do.x || lvl6x.x && Fo.y) ? 5 : (Ec.x || lvl3x.y && !Eo.w || lvl4x.y && !Bo.x || lvl6x.y && !Ho.w) ? 1 : lvl3x.x ? 3 : lvl3x.y ? 7 : lvl4x.x ? 2 : lvl4x.y ? 6 : lvl6x.x ? 4 : lvl6x.y ? 8 : 0;
    crn.y = (Ec.y && Eo.y || lvl3y.x && Eo.x || lvl4y.x && Fo.y || lvl6y.x && Do.x) ? 5 : (Ec.y || lvl3y.y && !Eo.z || lvl4y.y && !Bo.y || lvl6y.y && !Ho.z) ? 3 : lvl3y.x ? 1 : lvl3y.y ? 7 : lvl4y.x ? 4 : lvl4y.y ? 6 : lvl6y.x ? 2 : lvl6y.y ? 8 : 0;
    crn.z = (Ec.z && Eo.z || lvl3z.x && Eo.w || lvl4z.x && Fo.z || lvl6z.x && Do.w) ? 7 : (Ec.z || lvl3z.y && !Eo.y || lvl4z.y && !Ho.z || lvl6z.y && !Bo.y) ? 3 : lvl3z.x ? 1 : lvl3z.y ? 5 : lvl4z.x ? 4 : lvl4z.y ? 8 : lvl6z.x ? 2 : lvl6z.y ? 6 : 0;
    crn.w = (Ec.w && Eo.w || lvl3w.x && Eo.z || lvl4w.x && Do.w || lvl6w.x && Fo.z) ? 7 : (Ec.w || lvl3w.y && !Eo.x || lvl4w.y && !Ho.w || lvl6w.y && !Bo.x) ? 1 : lvl3w.x ? 3 : lvl3w.y ? 5 : lvl4w.x ? 2 : lvl4w.y ? 8 : lvl6w.x ? 4 : lvl6w.y ? 6 : 0;

    ivec4 mid;
    mid.x = (lvl2x.x && Eo.x || lvl2x.y && Eo.y || lvl5x.x && Do.x || lvl5x.y && Fo.y) ? 5 : lvl2x.x ? 1 : lvl2x.y ? 3 : lvl5x.x ? 2 : lvl5x.y ? 4 : (Ec.x && Dc.z && Ec.y && Fc.w) ? (Eo.x ? Eo.y ? 5 : 3 : 1) : 0;
    mid.y = (lvl2y.x && !Eo.y || lvl2y.y && !Eo.z || lvl5y.x && !Bo.y || lvl5y.y && !Ho.z) ? 3 : lvl2y.x ? 5 : lvl2y.y ? 7 : lvl5y.x ? 6 : lvl5y.y ? 8 : (Ec.y && Bc.w && Ec.z && Hc.x) ? (!Eo.y ? !Eo.z ? 3 : 7 : 5) : 0;
    mid.z = (lvl2z.x && Eo.w || lvl2z.y && Eo.z || lvl5z.x && Do.w || lvl5z.y && Fo.z) ? 7 : lvl2z.x ? 1 : lvl2z.y ? 3 : lvl5z.x ? 2 : lvl5z.y ? 4 : (Ec.z && Fc.x && Ec.w && Dc.y) ? (Eo.z ? Eo.w ? 7 : 1 : 3) : 0;
    mid.w = (lvl2w.x && !Eo.x || lvl2w.y && !Eo.w || lvl5w.x && !Bo.x || lvl5w.y && !Ho.w) ? 1 : lvl2w.x ? 5 : lvl2w.y ? 7 : lvl5w.x ? 6 : lvl5w.y ? 8 : (Ec.w && Hc.y && Ec.x && Bc.z) ? (!Eo.w ? !Eo.x ? 1 : 5 : 7) : 0;

    o_tags = uvec4(crn + 9 * mid);
  }
`;

export const FRAG_SCALEFX = INT_HEAD + PICTURE + BLOCKS + `
  uniform usampler2D u_tags;

  const ivec2 SOURCES[9] = ivec2[9](ivec2(0), ivec2(-1, 0), ivec2(-2, 0), ivec2(1, 0), ivec2(2, 0),
                                    ivec2(0, -1), ivec2(0, -2), ivec2(0, 1), ivec2(0, 2));

  void main() {
    ivec2 part, at = place(3, part);
    ivec4 tags = ivec4(texelFetch(u_tags, at, 0)), crn = tags % 9, mid = tags / 9;
    int from = part.y == 0 ? (part.x == 0 ? crn.x : part.x == 1 ? mid.x : crn.y)
             : part.y == 1 ? (part.x == 0 ? mid.w : part.x == 1 ? 0 : mid.y)
             : (part.x == 0 ? crn.w : part.x == 1 ? mid.z : crn.z);
    o_color = vec4(pixel(at + SOURCES[from]), 1.0);
  }
`;
