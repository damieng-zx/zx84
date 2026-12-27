/**
 * A monochrome plasma panel: a sheet of tiny neon lamps, one to each of the
 * machine's pixels, behind plain glass. In linear light throughout.
 *
 * The numbers are measured from Jamel Tayeb's photographs of a Toshiba T3200,
 * which show a card of its four shades and its cells close up.
 */

import { FRAG_HEAD } from '@/display/shaders/common.ts';
import { FACE } from '@/display/shaders/face.ts';
import { CELLS } from '@/display/shaders/cells.ts';
import { PLASMA_RISE } from '@/display/lcd.ts';

export const FRAG_PLASMA = FRAG_HEAD + FACE + CELLS + `
  uniform sampler2D u_glowTex;
  uniform float u_idle;          // light of a cell that is off
  uniform float u_glow;          // share of the light scattered in the glass
  uniform float u_drive;

  /** A cell at full light. It is far too bright for the red a display has, so
   *  red is at its limit from about a third of the way up, and from there on it
   *  is the green that grows: dark cells look red and bright ones orange. */
  const vec3 NEON = vec3(2.8, 0.125, 0.0038);

  /** The image holds the light a tube would give, so go by way of the grey. */
  float litAt(vec2 uv) {
    return pow(toDisplay(clamp(texture(u_image, uv).rgb, 0.0, 1.0)).g, ${PLASMA_RISE});
  }

  void main() {
    vec2 uv = vec2(gl_FragCoord.x, u_out.y - gl_FragCoord.y) / u_out;
    vec2 at = uv * u_cells, w = u_cells / u_out;

    vec2 rows = rowsAt(uv.y * u_rows);
    float lit = mix(litAt(vec2(uv.x, rows.x / u_rows)), litAt(vec2(uv.x, (rows.x + 1.0) / u_rows)), rows.y);
    if (u_shades > 1.0)
      lit = pow(shadedHere(vec3(pow(lit, 1.0 / ${PLASMA_RISE})), at).g, ${PLASMA_RISE});

    // The light of the whole cell comes from the part of it that is lamp.
    float open = 1.0 - u_gap;
    float lamp = cover(at.x, w.x, 0.0, open) * cover(at.y, w.y, 0.0, open) / (open * open);
    float light = mix(u_idle, 1.0, lit) * mix(1.0, lamp, u_strength);

    if (u_glow > 0.0) {
      // Most goes no further than the next cell, and the rest spreads wide.
      float near = litNear(at + 0.5 * u_gap);
      float wide = texture(u_glowTex, uv).g;
      light = mix(light, mix(u_idle, 1.0, 0.7 * near + 0.3 * wide), u_glow);
    }
    if (u_uneven > 0.0) {
      // No two cells are quite alike, and nor are any two parts of the panel.
      vec2 p = uv * vec2(u_out.x / u_out.y, 1.0);
      light *= 1.0 + u_uneven * (0.5 * (hash(vec3(at, 2.0)) - 0.5) + 0.5 * (patches(p * 2.0) - 0.5));
    }

    light *= stripes(uv.x);

    vec3 c = min(NEON * light * u_drive, 1.0) * attributeCells(uv);
    c = toDisplay(c);
    if (u_dither) c += (hash(vec3(gl_FragCoord.xy, mod(u_frame, 61.0))) - 0.5) / 255.0;
    o_color = vec4(c, 1.0);
  }
`;
