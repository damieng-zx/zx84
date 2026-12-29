/** Phosphor persistence, and the glow of light scattered inside the glass. */

import { FRAG_HEAD } from '@/display/shaders/common.ts';

/** This frame, or what is left of the last ones where that is brighter. */
export const FRAG_PERSIST = FRAG_HEAD + `
  uniform sampler2D u_now;
  uniform sampler2D u_before;
  uniform float u_decay;
  void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    vec3 now = texelFetch(u_now, p, 0).rgb;
    // The small subtraction carries the tail to black, which rounding to the
    // target's 8 bits would otherwise stop short of.
    vec3 before = texelFetch(u_before, p, 0).rgb * u_decay - 0.0003;
    o_color = vec4(max(now, before), 1.0);
  }
`;

/** One axis of a gaussian blur. */
export const FRAG_BLUR = FRAG_HEAD + `
  uniform sampler2D u_tex;
  uniform vec2 u_size;           // of the target
  uniform vec2 u_step;           // one target pixel along the blurred axis, in uv
  uniform float u_sigma;         // in target pixels
  void main() {
    vec2 uv = gl_FragCoord.xy / u_size;
    vec3 sum = vec3(0.0);
    float total = 0.0;
    int reach = min(int(ceil(u_sigma * 2.5)), 24);
    for (int i = -reach; i <= reach; i++) {
      float d = float(i);
      float w = exp(-0.5 * d * d / (u_sigma * u_sigma));
      sum += w * texture(u_tex, uv + d * u_step).rgb;
      total += w;
    }
    o_color = vec4(sum / total, 1.0);
  }
`;
