/** What the shaders of `PassScaler`s start with. Coordinates are the machine's
 *  pixels, y down. */

export const INT_HEAD = `#version 300 es
  precision highp float;
  precision highp int;
  precision highp usampler2D;
  precision highp isampler2D;
`;

/** The machine's picture, whose edge pixels go on for ever. */
export const PICTURE = `
  uniform sampler2D u_src;
  uniform ivec2 u_fold;     // dots of u_src to a pixel
  uniform ivec2 u_size;     // picture, in pixels

  vec3 pixel(ivec2 p) {
    return texelFetch(u_src, clamp(p, ivec2(0), u_size - 1) * u_fold, 0).rgb;
  }
`;

/** For a scaler that turns each pixel into a block. */
export const BLOCKS = `
  uniform ivec4 u_view;     // part of the picture drawn
  uniform bool u_flip;      // top row highest
  out vec4 o_color;

  /** The pixel being drawn, and which part of its block, both from the top left. */
  ivec2 place(int across, out ivec2 part) {
    ivec2 o = ivec2(gl_FragCoord.xy);
    if (u_flip) o.y = u_view.w * across - 1 - o.y;
    part = o % across;
    return u_view.xy + o / across;
  }
`;
