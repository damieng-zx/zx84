// Shared preamble for all upscale fragment shaders.
// Each shader reads from the emulator source texture (NEAREST filtered)
// and writes to the FBO at display resolution. All shaders receive:
//   u_tex      — source texture
//   u_texSize  — source dimensions in machine pixels (e.g. 352, 288)
export const UPSCALE_HEAD = `
  precision highp float;
  varying vec2 v_uv;
  uniform sampler2D u_tex;
  uniform vec2 u_texSize;
`;
