/** Repeat whole source texels. Source row zero is at the top of the canvas. */
export const FRAG_DIRECT = `#version 300 es
  precision highp float;
  precision highp int;
  uniform highp sampler2D u_src;
  uniform ivec4 u_view;
  uniform ivec2 u_repeat;
  out vec4 o_color;

  void main() {
    ivec2 pixel = ivec2(gl_FragCoord.xy) / u_repeat;
    pixel.y = u_view.w - 1 - pixel.y;
    o_color = vec4(texelFetch(u_src, u_view.xy + pixel, 0).rgb, 1.0);
  }
`;
