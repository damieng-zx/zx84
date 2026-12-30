/**
 * The 16 colours as the video chip gives them out, before a set decodes them:
 * red, green and blue each on or off, and a luminance line that lifts all three.
 * A provisional table; the two consoles' own colours come with the Display
 * pane's choices.
 */
export function rgbPalette(): Uint32Array {
  const out = new Uint32Array(16);
  for (let i = 0; i < 16; i++) {
    const [off, on] = i & 8 ? [0x50, 0xFF] : [0x00, 0xB4];
    const [r, g, b] = [1, 2, 4].map(bit => (i & bit ? on : off));
    out[i] = (0xFF000000 | (b << 16) | (g << 8) | r) >>> 0;
  }
  return out;
}
