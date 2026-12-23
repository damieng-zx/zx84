/**
 * MMPX — style-preserving pixel art magnification, 2x.
 *
 * Ported from the authors' own implementation, from "MMPX Style-Preserving
 * Pixel Art Magnification" (Journal of Computer Graphics Techniques 10:2, 2021),
 * https://casual-effects.com/research/McGuire2021PixelArt/
 *
 *   Copyright 2020 Morgan McGuire & Mara Gagiu. Available under the MIT license.
 *
 * See THIRD_PARTY.md. It only ever uses colours that are in the picture.
 */

import { BLOCKS, INT_HEAD, PICTURE } from '@/display/shaders/picture.ts';

export const FRAG_MMPX = INT_HEAD + PICTURE + BLOCKS + `
  // A colour as one number, 0xRRGGBB.
  int c(ivec2 p) {
    ivec3 v = ivec3(pixel(p) * 255.0 + 0.5);
    return v.r << 16 | v.g << 8 | v.b;
  }
  int light(int v) { return (v >> 16) + (v >> 8 & 255) + (v & 255); }

  bool all2(int b, int a0, int a1) { return b == a0 && b == a1; }
  bool all3(int b, int a0, int a1, int a2) { return b == a0 && b == a1 && b == a2; }
  bool all4(int b, int a0, int a1, int a2, int a3) { return b == a0 && b == a1 && b == a2 && b == a3; }
  bool any3(int b, int a0, int a1, int a2) { return b == a0 || b == a1 || b == a2; }
  bool none2(int b, int a0, int a1) { return b != a0 && b != a1; }
  bool none4(int b, int a0, int a1, int a2, int a3) { return b != a0 && b != a1 && b != a2 && b != a3; }

  void main() {
    ivec2 part, at = place(2, part);
    #define SRC(x, y) c(at + ivec2(x, y))

    //       P           out:
    //     A B C          J K
    //   Q D E F R        L M
    //     G H I
    //       S
    int A = SRC(-1, -1), B = SRC(0, -1), C = SRC(1, -1);
    int D = SRC(-1,  0), E = SRC(0,  0), F = SRC(1,  0);
    int G = SRC(-1,  1), H = SRC(0,  1), I = SRC(1,  1);
    o_color = vec4(pixel(at), 1.0);
    if (all4(E, A, B, C, D) && all4(E, F, G, H, I)) return;

    int P = SRC(0, -2), Q = SRC(-2, 0), R = SRC(2, 0), S = SRC(0, 2);
    int Bl = light(B), Dl = light(D), El = light(E), Fl = light(F), Hl = light(H);
    int J = E, K = E, L = E, M = E;

    // Slopes of 1:1. Of two thick areas only the darker is cut into, and square
    // corners and bumps on straight lines are left.
    if (D == B && D != H && D != F && (El >= Dl || E == A) && any3(E, A, C, G) && (El < Dl || A != D || E != P || E != Q)) J = D;
    if (B == F && B != D && B != H && (El >= Bl || E == C) && any3(E, A, C, I) && (El < Bl || C != B || E != P || E != R)) K = B;
    if (H == D && H != F && H != B && (El >= Hl || E == G) && any3(E, A, G, I) && (El < Hl || G != H || E != S || E != Q)) L = H;
    if (F == H && F != B && F != D && (El >= Fl || E == I) && any3(E, C, G, I) && (El < Fl || I != H || E != R || E != S)) M = F;

    // Where lines meet, but not the edge of a checkerboard.
    if (E != F && all4(E, C, I, D, Q) && all2(F, B, H) && F != SRC( 3, 0)) K = M = F;
    if (E != D && all4(E, A, G, F, R) && all2(D, B, H) && D != SRC(-3, 0)) J = L = D;
    if (E != H && all4(E, G, I, B, P) && all2(H, D, F) && H != SRC(0,  3)) L = M = H;
    if (E != B && all4(E, A, C, H, S) && all2(B, D, F) && B != SRC(0, -3)) J = K = B;

    // The tips of bright triangles.
    if (Bl < El && all4(E, G, H, I, S) && none4(E, A, D, C, F)) J = K = B;
    if (Hl < El && all4(E, A, B, C, P) && none4(E, D, G, I, F)) L = M = H;
    if (Fl < El && all4(E, A, D, G, Q) && none4(E, B, C, I, H)) K = M = F;
    if (Dl < El && all4(E, C, F, I, R) && none4(E, B, A, G, H)) J = L = D;

    // Slopes of 2:1, then of 1:2. These extend what was decided above.
    if (H != B) {
      if (none2(H, A, E) && H != C) {
        if (all3(H, G, F, R) && none2(H, D, SRC( 2, -1))) L = M;
        if (all3(H, I, D, Q) && none2(H, F, SRC(-2, -1))) M = L;
      }
      if (none2(B, I, G) && B != E) {
        if (all3(B, A, F, R) && none2(B, D, SRC( 2,  1))) J = K;
        if (all3(B, C, D, Q) && none2(B, F, SRC(-2,  1))) K = J;
      }
    }
    if (F != D) {
      if (none2(D, I, E) && D != C) {
        if (all3(D, A, H, S) && none2(D, B, SRC( 1,  2))) J = L;
        if (all3(D, G, B, P) && none2(D, H, SRC( 1, -2))) L = J;
      }
      if (none2(F, E, A) && F != G) {
        if (all3(F, C, H, S) && none2(F, B, SRC(-1,  2))) K = M;
        if (all3(F, I, B, P) && none2(F, H, SRC(-1, -2))) M = K;
      }
    }

    int v = part.y == 0 ? (part.x == 0 ? J : K) : (part.x == 0 ? L : M);
    o_color.rgb = vec3(v >> 16, v >> 8 & 255, v & 255) / 255.0;
  }
`;
