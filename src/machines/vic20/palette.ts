/**
 * The VIC's sixteen colours.
 *
 * The chip makes them as luminance and chroma, so any RGB set is a measurement
 * of one chip on one display, or someone's taste. The border and the characters
 * can only use the first eight; the background and the auxiliary colour can use
 * all sixteen.
 */

import type { DisplayChoice, SettingsView } from '@/machines/machine.ts';

export type Vic20ColorMap = 'mike' | 'damieng' | 'magazine';

/** RGB values as 32-bit pixels for a little-endian RGBA frame buffer. */
const pack = (rgb: readonly number[]): Uint32Array => Uint32Array.from(rgb,
  c => (0xFF000000 | ((c & 0xFF) << 16) | (c & 0xFF00) | (c >> 16)) >>> 0);

export const VIC20_PALETTES: Readonly<Record<Vic20ColorMap, Uint32Array>> = {
  // The widely used "Mike" measurements of a PAL 6561.
  mike: pack([
    0x000000, 0xFFFFFF, 0xB61F21, 0x4DF0FF, 0xB43FFF, 0x44E237, 0x1A34FF, 0xDCD71B,
    0xCA5400, 0xE9B072, 0xE79293, 0x9AF7FD, 0xE09FFF, 0x8FE493, 0x8290FF, 0xE5DE85,
  ]),
  // ZX84's own, with the feel of the Spectrum's palettes of those names.
  damieng: pack([
    0x000000, 0xFFFFFF, 0xB22A12, 0x82E9FD, 0xB34CEF, 0x3CE078, 0x124FDA, 0xE2BB53,
    0xB76519, 0xF9A76B, 0xFF846E, 0xD0F2F9, 0xE89AFF, 0x92EAA8, 0x609AFF, 0xF3E0B0,
  ]),
  magazine: pack([
    0x1C121B, 0xCED3D9, 0xA74F3A, 0x99BFD4, 0xBF6284, 0x8CB58A, 0x4D6A9D, 0xC5A751,
    0xAE6B3E, 0xD4996C, 0xD78472, 0xBAC8D1, 0xDA8FA2, 0xA7BE9F, 0x7195C4, 0xCDBF99,
  ]),
};

/** The default colours, before any setting is read. */
export const VIC20_PALETTE: Uint32Array = VIC20_PALETTES.mike;

/** The Display pane's choice of them. */
export const VIC20_COLOR_MAP_CHOICE: DisplayChoice = {
  setting: 'vic20-color-map',
  options: [
    { value: 'mike', label: 'Mike PAL', title: 'Measured from a PAL VIC-20' },
    { value: 'damieng', label: 'DamienG', title: 'Bold colours and warm yellows, on true black' },
    { value: 'magazine', label: 'Magazine', title: 'Muted and dusky, softened towards purple' },
  ],
};

/** The colours the Color map setting picks. */
export const vic20Palette = (view: SettingsView): Uint32Array =>
  VIC20_PALETTES[view.get<Vic20ColorMap>('vic20-color-map', 'mike')] ?? VIC20_PALETTE;

/** Colour names, for the debugger. */
export const VIC20_COLOUR_NAMES: readonly string[] = [
  'black', 'white', 'red', 'cyan', 'purple', 'green', 'blue', 'yellow',
  'orange', 'light orange', 'pink', 'light cyan', 'light purple', 'light green', 'light blue', 'light yellow',
];
