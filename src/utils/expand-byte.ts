/** Expand a bitmap byte MSB first. Shift each bit into the sign position,
 *  then extend it to a mask of zero (paper) or all ones (ink). */
export function expandByte(pixels: Uint32Array, at: number, bits: number, ink: number, paper: number): void {
  const diff = ink ^ paper;
  pixels[at] = paper ^ (diff & ((bits << 24) >> 31));
  pixels[at + 1] = paper ^ (diff & ((bits << 25) >> 31));
  pixels[at + 2] = paper ^ (diff & ((bits << 26) >> 31));
  pixels[at + 3] = paper ^ (diff & ((bits << 27) >> 31));
  pixels[at + 4] = paper ^ (diff & ((bits << 28) >> 31));
  pixels[at + 5] = paper ^ (diff & ((bits << 29) >> 31));
  pixels[at + 6] = paper ^ (diff & ((bits << 30) >> 31));
  pixels[at + 7] = paper ^ (diff & ((bits << 31) >> 31));
}
