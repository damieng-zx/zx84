/**
 * Sixteen-colour palettes drawn by artists, as alternatives to the ones that
 * follow the real ULA.
 *
 * From https://github.com/r-lyeh/4bit-palettes (public domain). SU has its
 * yellows warmed a little from the version published there.
 */

/** 0xRRGGBB rows, normal then bright: black, blue, red, magenta, green, cyan,
 *  yellow, white — packed into the ABGR words the display takes. */
function pack(...rgb: number[]): Uint32Array {
  return Uint32Array.from(rgb, c =>
    0xFF000000 | ((c & 0xFF) << 16) | (c & 0xFF00) | ((c >> 16) & 0xFF));
}

export const ARTIST_PALETTES = {
  /** Muted and dusky, softened towards purple. */
  su: pack(
    0x1D141C, 0x2F4A7B, 0x923417, 0x682444, 0x1F733F, 0x447894, 0xC2A645, 0x9A8F7D,
    0x1D141C, 0x415684, 0xB85042, 0x9E3A59, 0x4B7E57, 0x759DC4, 0xE2BF76, 0xCCCFD3,
  ),
  /** Clean and natural, on true black. */
  endesga: pack(
    0x000000, 0x252A43, 0xA22633, 0x68386C, 0x265C42, 0x009BB4, 0xFEAE34, 0xC0CBDC,
    0x000000, 0x124E8A, 0xE43B44, 0xB55088, 0x63C74D, 0x2CE8F5, 0xFEE761, 0xFFFFFF,
  ),
  /** Night blues, with warm reds and golds. */
  quirkafleeg: pack(
    0x061928, 0x193960, 0xB03111, 0x611A82, 0x3A9B18, 0x3681C1, 0xFF9A11, 0xC9C0A5,
    0x061928, 0x164B79, 0xE33213, 0x8C1679, 0x77BB04, 0x39A2E2, 0xF0BC04, 0xF9F4E1,
  ),
  /** Peach yellows, which suit faces. */
  skin: pack(
    0x000000, 0x360088, 0x9D2300, 0x89008C, 0x009300, 0x0076D7, 0xCF7A25, 0xCB9F70,
    0x000000, 0x2000D2, 0xCC0000, 0xE1004F, 0x00CC00, 0x00B7DD, 0xFFAE78, 0xFFF5CC,
  ),
  /** Soft pastels, after the TIC-80 fantasy console. */
  tic80: pack(
    0x11131E, 0x29376F, 0x5D265C, 0x6C5687, 0x257078, 0x40A6F7, 0xEF7D56, 0x94B0C2,
    0x11131E, 0x3A5DC8, 0xB13E53, 0xF170A7, 0x38B764, 0x73EEF6, 0xFECD74, 0xF4F4F4,
  ),
  /** Bright, with azure blues and orange yellows. */
  dream: pack(
    0x000000, 0x00409F, 0xCC0000, 0xC404D9, 0x009000, 0x3982F9, 0xFF8811, 0xD8C4A9,
    0x000000, 0x0050FF, 0xFF2803, 0xFE0A7D, 0x40C000, 0x03DABF, 0xFABC3A, 0xFFFF96,
  ),
};
