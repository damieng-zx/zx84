/**
 * The monitors, televisions and flat panels the Monitor pane offers.
 *
 * A preset is a complete set of tube, panel and signal settings, in the units the
 * settings are stored in (the sliders' 0-100, the mask pitch in hundredths of a
 * millimetre). It leaves the picture controls (brightness, contrast,
 * saturation, gamma, the attribute grid) as the user set them, as swapping the monitor on a desk
 * would not. Which preset is selected is not stored: it is whichever one the
 * settings match, so moving a slider reads as Custom. The signal is the
 * exception: a preset plugs in the lead that set was mostly used with, but
 * changing the lead does not change which monitor it is.
 *
 * Mask types and pitches come from service manuals and collectors' databases
 * except where marked "est.", which is typical of the class of tube. Nobody
 * published the rest (how grey the glass was, how blue the white, how far out
 * the guns drifted), so those are set by eye, to look like the set in use and
 * not like its neighbours in this list.
 */

import {
  MASK_APERTURE, MASK_LCD, MASK_NONE, MASK_SHADOW, MASK_SLOT,
  TUBE_CYLINDRICAL, TUBE_FLAT, TUBE_SPHERICAL, type Signal,
} from '@/display/look.ts';
import { ALL_SHADES, DITHER_DISPLAY, DITHER_NONE, MIN_SHADES, SUBPIXELS_BGR, SUBPIXELS_NONE, SUBPIXELS_RGB, type Panel } from '@/display/lcd.ts';
import type { Phosphor } from '@/display/phosphor.ts';

export interface MonitorSettings {
  readonly 'phosphor': Phosphor;
  readonly 'signal': Signal;
  readonly 'scanlines': number;
  readonly 'smoothing': number;
  readonly 'mask-type': number;
  readonly 'mask-strength': number;
  readonly 'mask-pitch': number;
  readonly 'wires': number;
  readonly 'wire-count': number;
  readonly 'glow': number;
  readonly 'persistence': number;
  readonly 'convergence': number;
  readonly 'roll': number;
  readonly 'curvature-mode': number;
  readonly 'curvature': number;
  readonly 'noise': number;
  readonly 'cross-talk': number;
  readonly 'chroma-noise': number;
  readonly 'ghosting': number;
  readonly 'detune': number;
  readonly 'light-output': number;
  readonly 'white-point': number;
  readonly 'black-level': number;
  readonly 'panel': Panel;
  readonly 'invert': number;
  readonly 'subpixels': number;
  readonly 'response': number;
  readonly 'view-angle': number;
  readonly 'edge-light': number;
  readonly 'uneven': number;
  readonly 'unlit': number;
  readonly 'shadow': number;
  readonly 'grain': number;
  readonly 'shades': number;
  readonly 'dither': number;
  readonly 'banding': number;
}

export type MonitorSettingKey = keyof MonitorSettings;
/** The picture controls: beside the presets, not part of them. */
export type PictureKey = 'brightness' | 'contrast' | 'saturation' | 'gamma' | 'attr-grid';
export type NumericMonitorKey = Exclude<MonitorSettingKey, 'phosphor' | 'signal' | 'panel'> | PictureKey;

/** Lowest and highest value of each control. */
export const MONITOR_RANGES: { readonly [K in NumericMonitorKey]: readonly [min: number, max: number] } = {
  'brightness': [-50, 50], 'contrast': [0, 100], 'saturation': [0, 100], 'gamma': [-50, 50],
  'attr-grid': [0, 100],
  'light-output': [50, 150], 'white-point': [50, 120], 'black-level': [0, 100],
  'scanlines': [0, 100], 'smoothing': [0, 100], 'glow': [0, 100], 'persistence': [0, 100],
  'convergence': [0, 100], 'roll': [0, 100], 'noise': [0, 100],
  'cross-talk': [0, 100], 'chroma-noise': [0, 100], 'ghosting': [0, 100], 'detune': [-50, 50],
  'mask-type': [MASK_NONE, MASK_LCD], 'mask-strength': [0, 100], 'mask-pitch': [25, 150],
  'wires': [0, 100], 'wire-count': [1, 2],
  'curvature-mode': [TUBE_FLAT, TUBE_CYLINDRICAL], 'curvature': [0, 100],
  'invert': [0, 1], 'subpixels': [SUBPIXELS_NONE, SUBPIXELS_BGR], 'response': [0, 300], 'view-angle': [0, 100],
  'edge-light': [-100, 100], 'uneven': [0, 100],
  'unlit': [0, 100], 'shadow': [0, 100], 'grain': [0, 100],
  'shades': [MIN_SHADES, ALL_SHADES], 'dither': [DITHER_NONE, DITHER_DISPLAY], 'banding': [0, 100],
};

export interface MonitorPreset {
  readonly id: string;
  readonly label: string;
  readonly group: string;
  readonly settings: MonitorSettings;
}

export const FLAT: MonitorSettings = {
  'phosphor': 'color', 'signal': 'rgb',
  'scanlines': 0, 'smoothing': 0,
  'mask-type': MASK_NONE, 'mask-strength': 60, 'mask-pitch': 42, 'wires': 12, 'wire-count': 1,
  'glow': 0, 'persistence': 0, 'convergence': 0, 'roll': 0,
  'curvature-mode': TUBE_FLAT, 'curvature': 0,
  'noise': 0, 'cross-talk': 50, 'chroma-noise': 0, 'ghosting': 20, 'detune': 0,
  'light-output': 100, 'white-point': 65, 'black-level': 0,
  'panel': 'color', 'invert': 0, 'subpixels': SUBPIXELS_NONE, 'response': 0, 'view-angle': 0, 'edge-light': 0, 'uneven': 0,
  'unlit': 0, 'shadow': 0, 'grain': 0, 'shades': ALL_SHADES, 'dither': DITHER_NONE, 'banding': 0,
};

const NO_SCREEN = 'No screen';
const FLAT_PANELS = 'Flat panels';
const MONITORS = 'Colour monitors';
const TELEVISIONS = 'Televisions';
const MONO = 'Monochrome monitors';

export const MONITOR_PRESETS: readonly MonitorPreset[] = [
  { id: 'raw', label: 'Raw pixels', group: NO_SCREEN, settings: FLAT },

  {
    // Nothing but the grid of its pixels.
    id: 'lcd', label: 'LCD panel', group: FLAT_PANELS,
    settings: { ...FLAT, 'mask-type': MASK_LCD, 'mask-strength': 50 },
  },
  {
    id: 'desktop-lcd', label: 'Modern desktop LCD', group: FLAT_PANELS,
    settings: {
      ...FLAT, 'mask-type': MASK_LCD, 'mask-strength': 25, 'subpixels': SUBPIXELS_RGB,
      'response': 8, 'light-output': 150, 'black-level': 6,
    },
  },
  {
    // The first flat screen on many a desk: 25 ms on the box and more in use,
    // a bluish light, and a different picture at the top than at the bottom.
    id: 'tn-lcd', label: 'Early 2000s TN monitor', group: FLAT_PANELS,
    settings: {
      ...FLAT, 'mask-type': MASK_LCD, 'mask-strength': 40, 'subpixels': SUBPIXELS_RGB, 'smoothing': 10,
      'response': 45, 'view-angle': 45,
      'light-output': 120, 'white-point': 75, 'black-level': 35,
    },
  },
  {
    // Supertwist without a transistor to each pixel: anything that moves smears.
    id: 'stn-laptop', label: 'Early laptop', group: FLAT_PANELS,
    settings: {
      ...FLAT, 'mask-type': MASK_LCD, 'mask-strength': 60, 'panel': 'olive',
      'response': 250, 'view-angle': 25, 'uneven': 20, 'shadow': 30,
    },
  },
  {
    // The little text modules in printers and coffee machines, big and close
    // up. This one has two lamps showing at each end.
    id: 'module-yellow', label: 'Text module, yellow-green', group: FLAT_PANELS,
    settings: {
      ...FLAT, 'mask-type': MASK_LCD, 'mask-strength': 100, 'panel': 'yellow',
      'response': 150, 'edge-light': 70, 'uneven': 50, 'unlit': 8, 'shadow': 37, 'grain': 8,
    },
  },
  {
    // Lit by the room as well, off a grainy reflector behind the glass.
    id: 'module-green', label: 'Text module, green', group: FLAT_PANELS,
    settings: {
      ...FLAT, 'mask-type': MASK_LCD, 'mask-strength': 100, 'panel': 'green',
      'response': 150, 'edge-light': -85, 'uneven': 25, 'unlit': 4, 'shadow': 88, 'grain': 50,
    },
  },
  {
    // White on blue, where the squares of the unlit pixels show.
    id: 'module-blue', label: 'Text module, blue', group: FLAT_PANELS,
    settings: {
      ...FLAT, 'mask-type': MASK_LCD, 'mask-strength': 80, 'panel': 'blue',
      'response': 150, 'edge-light': 35, 'uneven': 35, 'unlit': 20, 'shadow': 75,
    },
  },
  {
    // Neon behind glass, with as many shades as the picture asks for.
    id: 'plasma', label: 'Orange plasma', group: FLAT_PANELS,
    settings: {
      ...FLAT, 'mask-type': MASK_LCD, 'mask-strength': 60, 'panel': 'plasma',
      'glow': 40, 'unlit': 30, 'uneven': 10, 'banding': 25,
    },
  },
  {
    // The 1987 portable: four shades, and cells that never go quite dark.
    // Measured from photographs of one.
    id: 'toshiba-t3200', label: 'Toshiba T3200', group: FLAT_PANELS,
    settings: {
      ...FLAT, 'mask-type': MASK_LCD, 'mask-strength': 100, 'panel': 'plasma',
      'glow': 50, 'unlit': 50, 'uneven': 20, 'banding': 50, 'shades': 4, 'dither': DITHER_DISPLAY,
    },
  },

  {
    // The schoolroom one: standard-resolution tube with big dots and pale glass.
    id: 'cub-1431', label: 'Microvitec CUB', group: MONITORS,
    settings: { // mask type est.
      ...FLAT, 'scanlines': 40, 'smoothing': 6,
      'mask-type': MASK_SHADOW, 'mask-strength': 80, 'mask-pitch': 64,
      'glow': 4, 'persistence': 4, 'convergence': 14,
      'curvature-mode': TUBE_SPHERICAL, 'curvature': 55,
      'light-output': 145, 'white-point': 72, 'black-level': 22,
    },
  },
  {
    // A TV-grade tube in a computer's clothes: soft and a little warm.
    id: 'amstrad-ctm644', label: 'Amstrad CTM644', group: MONITORS,
    settings: { // est. slot mask, 0.60 mm
      ...FLAT, 'scanlines': 30, 'smoothing': 22,
      'mask-type': MASK_SLOT, 'mask-strength': 55, 'mask-pitch': 60,
      'glow': 8, 'persistence': 8, 'convergence': 16,
      'curvature-mode': TUBE_SPHERICAL, 'curvature': 60,
      'light-output': 115, 'white-point': 58, 'black-level': 25,
    },
  },
  {
    // One design under two badges, the 1084 being Philips-built.
    id: 'philips-cm8833', label: 'Philips CM8833 / Commodore 1084', group: MONITORS,
    settings: {
      ...FLAT, 'scanlines': 55, 'smoothing': 8,
      'mask-type': MASK_SLOT, 'mask-strength': 50, 'mask-pitch': 42,
      'glow': 5, 'persistence': 5, 'convergence': 8,
      'curvature-mode': TUBE_SPHERICAL, 'curvature': 40,
      'light-output': 130, 'white-point': 70, 'black-level': 10,
    },
  },
  {
    // The C64's own monitor. It has no RGB input: the C64 sends it brightness
    // and colour on separate wires, which was later called S-Video.
    id: 'commodore-1702', label: 'Commodore 1702', group: MONITORS,
    settings: {
      ...FLAT, 'signal': 'svideo', 'scanlines': 45, 'smoothing': 10,
      'mask-type': MASK_SLOT, 'mask-strength': 55, 'mask-pitch': 64,
      'glow': 9, 'persistence': 8, 'convergence': 12,
      'curvature-mode': TUBE_SPHERICAL, 'curvature': 70,
      'light-output': 135, 'white-point': 56, 'black-level': 20,
    },
  },
  {
    // A 12-inch tube, so finer dots and a thinner beam, and a cold white.
    id: 'atari-sc1224', label: 'Atari SC1224', group: MONITORS,
    settings: {
      ...FLAT, 'scanlines': 65, 'smoothing': 3,
      'mask-type': MASK_SHADOW, 'mask-strength': 50, 'mask-pitch': 38,
      'glow': 3, 'convergence': 5,
      'curvature-mode': TUBE_SPHERICAL, 'curvature': 35,
      'light-output': 135, 'white-point': 88, 'black-level': 12,
    },
  },
  {
    // The studio one: pin sharp, bright, true blacks, fine vertical stripes.
    // A 14-inch, so its grille has a single wire.
    id: 'sony-pvm', label: 'Sony PVM', group: MONITORS,
    settings: {
      ...FLAT, 'scanlines': 30,
      'mask-type': MASK_APERTURE, 'mask-strength': 40, 'mask-pitch': 25,
      'glow': 1,
      'curvature-mode': TUBE_CYLINDRICAL, 'curvature': 35,
      'light-output': 135,
    },
  },
  {
    // A 19-inch tube run flat out: heavy black gaps between fat bright lines.
    id: 'arcade', label: 'Arcade cabinet', group: MONITORS,
    settings: { // pitch from another 19-inch arcade tube
      ...FLAT, 'scanlines': 95, 'smoothing': 4,
      'mask-type': MASK_SLOT, 'mask-strength': 70, 'mask-pitch': 82,
      'glow': 12, 'persistence': 6, 'convergence': 18,
      'curvature-mode': TUBE_SPHERICAL, 'curvature': 50,
      'light-output': 150, 'white-point': 75,
    },
  },

  {
    id: 'trinitron-tv', label: 'Sony Trinitron TV', group: TELEVISIONS,
    settings: { // est. 0.50 mm
      ...FLAT, 'scanlines': 40, 'smoothing': 8,
      'mask-type': MASK_APERTURE, 'mask-strength': 70, 'mask-pitch': 50, 'wires': 21, 'wire-count': 2,
      'glow': 5, 'persistence': 5, 'convergence': 6,
      'curvature-mode': TUBE_CYLINDRICAL, 'curvature': 45, 'noise': 2,
      'light-output': 140, 'white-point': 93, 'black-level': 4,
    },
  },
  {
    // The 14-inch set in the bedroom.
    id: 'portable-tv', label: 'Portable colour TV', group: TELEVISIONS,
    settings: { // est. 0.65 mm
      ...FLAT, 'signal': 'composite', 'scanlines': 40, 'smoothing': 20,
      'mask-type': MASK_SLOT, 'mask-strength': 15, 'mask-pitch': 65,
      'glow': 10, 'persistence': 10, 'roll': 12, 'convergence': 28,
      'curvature-mode': TUBE_SPHERICAL, 'curvature': 65, 'noise': 6,
      'light-output': 120, 'white-point': 80, 'black-level': 25,
    },
  },
  {
    // The family set: three separate guns that never quite line up, a round
    // pale face, and the computer coming in through the aerial socket.
    id: 'seventies-tv', label: 'Big 1970s colour TV', group: TELEVISIONS,
    settings: { // est. 0.85 mm
      ...FLAT, 'signal': 'rf', 'scanlines': 25, 'smoothing': 38,
      'mask-type': MASK_SHADOW, 'mask-strength': 75, 'mask-pitch': 85,
      'glow': 18, 'persistence': 15, 'roll': 22, 'convergence': 80,
      'curvature-mode': TUBE_SPHERICAL, 'curvature': 100, 'noise': 20, 'chroma-noise': 15,
      'light-output': 120, 'white-point': 54, 'black-level': 45,
    },
  },
  {
    id: 'bw-tv', label: 'Black and white portable', group: TELEVISIONS,
    settings: {
      ...FLAT, 'phosphor': 'white', 'signal': 'rf', 'scanlines': 40, 'smoothing': 28,
      'glow': 12, 'persistence': 12,
      'roll': 22, 'curvature-mode': TUBE_SPHERICAL, 'curvature': 90, 'noise': 18,
      'light-output': 120, 'black-level': 40,
    },
  },

  {
    // The Amstrad GT65 and its many cousins.
    id: 'green-screen', label: 'Green screen', group: MONO,
    settings: {
      ...FLAT, 'phosphor': 'green', 'scanlines': 60, 'smoothing': 6,
      'glow': 7, 'persistence': 15,
      'curvature-mode': TUBE_SPHERICAL, 'curvature': 50,
      'light-output': 125, 'black-level': 12,
    },
  },
  {
    // The IBM 5151 and Apple Monitor III: everything that moves leaves a trail.
    id: 'slow-green-screen', label: 'Green screen, slow phosphor', group: MONO,
    settings: {
      ...FLAT, 'phosphor': 'green', 'scanlines': 80,
      'glow': 14, 'persistence': 95,
      'curvature-mode': TUBE_SPHERICAL, 'curvature': 45,
      'light-output': 125,
    },
  },
  {
    id: 'amber-screen', label: 'Amber screen', group: MONO,
    settings: {
      ...FLAT, 'phosphor': 'amber', 'scanlines': 70, 'smoothing': 3,
      'glow': 9, 'persistence': 40,
      'curvature-mode': TUBE_SPHERICAL, 'curvature': 45,
      'light-output': 130, 'black-level': 6,
    },
  },
  {
    // The crisp desktop-publishing kind, nearly flat.
    id: 'white-screen', label: 'Paper-white screen', group: MONO,
    settings: {
      ...FLAT, 'phosphor': 'white', 'scanlines': 35,
      'glow': 2,
      'curvature-mode': TUBE_SPHERICAL, 'curvature': 20,
      'light-output': 130,
    },
  },
];

/** Attribute cells were once a mask, by this number, with a strength like the
 *  rest. */
const OLD_MASK_ATTR = 5;

/** What a saved mask and strength from then are now, or null if not that one. */
export function legacyAttributeMask(mask: unknown, strength: unknown): { 'mask-type': number; 'attr-grid': number } | null {
  if (mask !== OLD_MASK_ATTR) return null;
  const known = typeof strength === 'number' && Number.isFinite(strength);
  return { 'mask-type': MASK_NONE, 'attr-grid': known ? strength : FLAT['mask-strength'] };
}

export const CUSTOM_PRESET = 'custom';

/** What makes the settings a preset: all of it but the lead it is plugged in with. */
export const PRESET_KEYS = (Object.keys(FLAT) as MonitorSettingKey[]).filter(k => k !== 'signal');

/** Whether every one of `keys` reads as `settings` has it. */
export function matches<K extends string>(
  settings: { readonly [P in K]: unknown }, read: (key: K) => unknown, keys: readonly K[],
): boolean {
  // Read every key each time: the caller may be tracking them.
  return keys.map(k => settings[k] === read(k)).every(Boolean);
}

/** Monitors saved by 0.13 and earlier, by what they are now. 'raw' is left
 *  out: its user may have moved the sliders, and those still mean the same. */
const LEGACY_IDS: Record<string, string> = {
  'lcd': 'lcd',
  'microvitec-cub': 'cub-1431',
  'philips-cm8833': 'philips-cm8833',
  'commodore-1080': 'philips-cm8833',
  'amstrad-cm14': 'amstrad-ctm644',
  'sony-trinitron': 'sony-pvm',
  'atari-sc1224': 'atari-sc1224',
  'cheap-tv': 'portable-tv',
};

/** The settings to give someone who had chosen monitor `id` before presets
 *  were matched by value, or null to leave theirs alone. */
export function legacyMonitorSettings(id: string): MonitorSettings | null {
  if (!Object.prototype.hasOwnProperty.call(LEGACY_IDS, id)) return null;
  return MONITOR_PRESETS.find(p => p.id === LEGACY_IDS[id])?.settings ?? null;
}
