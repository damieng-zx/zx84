/** What the tube and panel shaders have in common. */

export const FACE = `
  uniform sampler2D u_image;     // the picture, top row first
  uniform vec2 u_out;            // output size in pixels
  uniform float u_rows;          // rows in u_image
  uniform float u_lines;         // scanlines in the picture
  uniform float u_attrGrid;      // depth of the chequer over attribute cells

  /** Concentrate c onto a pattern of transmission m (1 at most) and mean mu,
   *  never passing 1. The mean is kept for as much of the pattern as there is
   *  headroom for; some of the rest is drawn anyway and paid for in brightness,
   *  or a bright picture would hide the difference between one mask and another. */
  vec3 through(vec3 c, vec3 m, float mu, float strength) {
    vec3 room = (1.0 / max(c, 1e-4) - 1.0) / (1.0 / mu - 1.0);
    vec3 s = min(vec3(strength), mix(room, vec3(strength), 0.4));
    vec3 peak = c * (1.0 + s * (1.0 / mu - 1.0));
    return c * (1.0 + s * (m / mu - 1.0)) / max(peak, 1.0);
  }

  /** The light of the 8x8 attribute cells of a centred 256x192 screen, every
   *  other one darkened. */
  float attributeCells(vec2 uv) {
    vec2 square = vec2(u_out.x / u_out.y * u_lines, u_lines);
    vec2 p = uv * square - 0.5 * (square - vec2(256.0, 192.0));
    if (any(lessThan(p, vec2(0.0))) || any(greaterThanEqual(p, vec2(256.0, 192.0)))) return 1.0;
    vec2 cell = floor(p / 8.0);
    return 1.0 - 0.7 * u_attrGrid * (1.0 - mod(cell.x + cell.y, 2.0));
  }
`;
