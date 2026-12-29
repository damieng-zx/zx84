/** Shared pieces of the WebGL2 display passes. */

/** One triangle over the whole target; no buffers needed. */
export const FULLSCREEN_VERT = `#version 300 es
  void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  }
`;

export const FRAG_HEAD = `#version 300 es
  precision highp float;
  precision highp int;
  out vec4 o_color;

  vec3 toLinear(vec3 c) {
    return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
  }
  vec3 toDisplay(vec3 c) {
    return mix(c * 12.92, 1.055 * pow(max(c, 1e-6), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  }
  // Noise from 0 to 1 for a whole-numbered place and time (fractions are dropped).
  // Unsigned products wrap, and each shift folds the well-mixed top bits back
  // into the bottom ones. The constants are the fractions of the square roots
  // of 2, 3, 5, 7 and 11, made odd.
  float hash(vec3 p) {
    uvec3 n = uvec3(ivec3(floor(p)));
    uint h = n.x * 0x6A09E667u ^ n.y * 0xBB67AE85u ^ n.z * 0x3C6EF373u;
    h = (h ^ h >> 16) * 0xA54FF53Bu;
    h = (h ^ h >> 15) * 0x510E527Fu;
    return float((h ^ h >> 16) >> 8) / 16777216.0;
  }
`;
