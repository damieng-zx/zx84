/**
 * How the screen should look: everything a renderer needs to know beyond the
 * pixels themselves, as one value. The shell derives it from the settings and
 * hands it over whole (`IScreenRenderer.setLook`).
 */

import type { PhosphorTint } from '@/display/phosphor.ts';
import { DITHER_DISPLAY, DITHER_NONE, SUBPIXELS_BGR, SUBPIXELS_NONE, type PanelColors } from '@/display/lcd.ts';
import { NEUTRAL_KELVIN } from '@/display/white-point.ts';

/** What carries the picture from the machine to the tube. */
export type Signal = 'rgb' | 'svideo' | 'composite' | 'rf';

export const SIGNALS: readonly { id: Signal; label: string; title: string }[] = [
  { id: 'rgb', label: 'RGB', title: 'Separate red, green and blue: nothing lost on the way' },
  { id: 'svideo', label: 'S-Video', title: 'Brightness and colour on separate wires: soft colour edges, no dot crawl' },
  { id: 'composite', label: 'Composite', title: 'Brightness and colour on one wire: bleeding colour, dot crawl and rainbows on fine detail' },
  { id: 'rf', label: 'Aerial (RF)', title: 'Composite through a modulator and a tuner: softer, with ghosting and snow' },
];

export function parseSignal(v: string): Signal {
  return SIGNALS.find(s => s.id === v)?.id ?? 'rgb';
}

export const MASK_NONE = 0;
export const MASK_SHADOW = 1;
export const MASK_APERTURE = 2;
export const MASK_SLOT = 3;
/** Not a tube at all but a flat panel, LCD or plasma, which has pixels of its own. */
export const MASK_LCD = 4;

/** Whether a mask is a tube's phosphor pattern, pitched in millimetres. */
export function isTubeMask(mask: number): boolean {
  return mask >= MASK_SHADOW && mask <= MASK_SLOT;
}

export const TUBE_FLAT = -1;
export const TUBE_SPHERICAL = 0;
export const TUBE_CYLINDRICAL = 1;

/**
 * How a machine's picture falls against the colour subcarrier it is sent on, in
 * subcarrier cycles. Whole numbers to a line and a frame hold false colours still.
 */
export interface ColourCarrier {
  /** In the width of one square pixel. */
  readonly perPixel: number;
  readonly perLine: number;
  readonly perFrame: number;
}

export interface ScreenLook {
  /** Upscaler: 0 none, 4 xBR-lv2, 5 xBR-lv3, 7 Depixelize, 8 ScaleFX/MMPX, 9 Contour. */
  scalingMode: number;
  /** The machine's blocks of two colours, which Contour needs; null for none. */
  colorBlock: readonly [width: number, height: number] | null;

  // ── The picture controls on the front of the set
  /** -1..1, 0 neutral. */
  brightness: number;
  /** 0..2, 1 neutral. */
  contrast: number;
  /** 0 (grey)..2, 1 neutral. */
  saturation: number;
  /** 0.25..4, 1 neutral. */
  gamma: number;
  /** A monochrome tube's colour; null for a colour tube. */
  phosphor: PhosphorTint;
  /** How far every other 8x8 attribute cell is darkened. 0..1 */
  attrGrid: number;

  // ── The signal
  signal: Signal;
  /** 60 Hz machines are encoded as NTSC, the rest as PAL. */
  ntsc: boolean;
  /** The machine's own carrier timing, or null for the TV system's. */
  carrier: ColourCarrier | null;
  /** 0..1 */
  noise: number;
  /** How far brightness and colour leak into each other on a shared wire: 0
   *  for a perfect separation, 1 for an ordinary set's, up to 2. */
  crossTalk: number;
  /** Noise in the colour alone, on anything but RGB. 0..1 */
  chromaNoise: number;
  /** The reflection that follows an aerial picture a little late. 0..1 */
  ghost: number;
  /** How far an aerial signal is off tune: below 0 it loses colour and detail,
   *  above it edges ring and the sound shows on the picture. -1..1 */
  detune: number;

  // ── The tube or panel. Strengths are 0 (absent) to 1.
  /** Light output, 1 for the picture as the machine sent it. */
  drive: number;
  /** Colour temperature of white in kelvin; 6500 is the display's own. */
  whitePoint: number;
  /** How far black is lifted: by room light on a tube's face, or by what gets
   *  past a panel's crystals. */
  blackLevel: number;
  /** How tight the beam is: the depth of the gaps between lines. */
  scanlines: number;
  /** Defocus of the beam spot. */
  softness: number;
  /** MASK_LCD draws a panel, and nothing of a tube's below but its strength,
   *  and on a plasma panel its glow. */
  mask: number;
  maskStrength: number;
  /** Phosphor triad pitch in millimetres on a 14-inch tube. */
  maskPitch: number;
  /** Depth of the shadow of the wires that steady an aperture grille. */
  wires: number;
  /** One on a small tube, two on a big one. */
  wireCount: number;
  /** Light scattered in the glass. */
  glow: number;
  /** Afterglow of the phosphor from frame to frame. */
  persistence: number;
  /** Misalignment of the three guns, worst at the edges. */
  convergence: number;
  /** The band of light that rolls down a picture out of step with the eye. */
  roll: number;
  curvature: number;
  /** TUBE_SPHERICAL or TUBE_CYLINDRICAL. */
  tubeShape: number;

  // ── The panel, for MASK_LCD
  /** A monochrome LCD's two colours; null for any other panel. */
  panel: PanelColors | null;
  /** Neon lamps in place of an LCD. Of what follows they have only `shades`,
   *  `dither`, `invert`, `uneven`, `banding` and `unlit`. */
  plasma: boolean;
  /** How many brightnesses a pixel has, or each colour of one; 0 for no limit. */
  shades: number;
  /** DITHER_NONE, DITHER_MACHINE or DITHER_DISPLAY. */
  dither: number;
  /** SUBPIXELS_NONE, SUBPIXELS_RGB or SUBPIXELS_BGR. */
  subpixels: number;
  /** Share of a change still to come a frame later. */
  lag: number;
  /** How far off square on the panel is seen: dark at the top, pale below. */
  viewAngle: number;
  /** Lamps showing at the two ends, up to 1, or a shaded rim, down to -1. */
  edgeLight: number;
  /** Dark for light and light for dark, as the panel is sent it. */
  invert: boolean;
  /** How patchy the light of the panel is. */
  uneven: number;
  /** Upright stripes, from the chips that drive its columns not being alike. */
  banding: number;
  /** How far a monochrome panel's pixels show when they are off: as squares on
   *  an LCD, or by the faint glow that keeps a plasma cell ready to fire. */
  unlit: number;
  /** Depth of the shadow that those which are on cast behind them. */
  shadow: number;
  /** Texture of a monochrome panel's reflector. */
  grain: number;
}

/** The emulator's pixels, untouched. */
export const RAW_LOOK: Readonly<ScreenLook> = {
  scalingMode: 0, colorBlock: null,
  brightness: 0, contrast: 1, saturation: 1, gamma: 1, phosphor: null, attrGrid: 0,
  signal: 'rgb', ntsc: false, carrier: null, noise: 0, crossTalk: 1, chromaNoise: 0, ghost: 0.2, detune: 0,
  drive: 1, whitePoint: NEUTRAL_KELVIN, blackLevel: 0,
  scanlines: 0, softness: 0,
  mask: MASK_NONE, maskStrength: 0, maskPitch: 0.42, wires: 0, wireCount: 1,
  glow: 0, persistence: 0, convergence: 0, roll: 0,
  curvature: 0, tubeShape: TUBE_SPHERICAL,
  panel: null, plasma: false, shades: 0, dither: DITHER_NONE, subpixels: SUBPIXELS_NONE, lag: 0, viewAngle: 0, edgeLight: 0, invert: false, uneven: 0, banding: 0, unlit: 0, shadow: 0, grain: 0,
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The look with every value inside the range the shaders are written for. */
export function clampLook(l: ScreenLook): ScreenLook {
  return {
    ...l,
    scalingMode: l.scalingMode | 0,
    brightness: clamp(l.brightness, -1, 1),
    contrast: clamp(l.contrast, 0, 2),
    saturation: clamp(l.saturation, 0, 2),
    gamma: clamp(l.gamma, 0.25, 4),
    attrGrid: clamp(l.attrGrid, 0, 1),
    noise: clamp(l.noise, 0, 1),
    crossTalk: clamp(l.crossTalk, 0, 2),
    chromaNoise: clamp(l.chromaNoise, 0, 1),
    ghost: clamp(l.ghost, 0, 1),
    detune: clamp(l.detune, -1, 1),
    drive: clamp(l.drive, 0.25, 2),
    whitePoint: clamp(l.whitePoint, 4000, 25000),
    blackLevel: clamp(l.blackLevel, 0, 1),
    scanlines: clamp(l.scanlines, 0, 1),
    softness: clamp(l.softness, 0, 1),
    mask: clamp(l.mask | 0, MASK_NONE, MASK_LCD),
    maskStrength: clamp(l.maskStrength, 0, 1),
    maskPitch: clamp(l.maskPitch, 0.2, 2),
    wires: clamp(l.wires, 0, 1),
    wireCount: clamp(l.wireCount | 0, 1, 2),
    glow: clamp(l.glow, 0, 1),
    persistence: clamp(l.persistence, 0, 1),
    convergence: clamp(l.convergence, 0, 1),
    roll: clamp(l.roll, 0, 1),
    curvature: clamp(l.curvature, 0, 1),
    tubeShape: clamp(l.tubeShape | 0, TUBE_SPHERICAL, TUBE_CYLINDRICAL),
    shades: clamp(l.shades | 0, 0, 256),
    dither: clamp(l.dither | 0, DITHER_NONE, DITHER_DISPLAY),
    subpixels: clamp(l.subpixels | 0, SUBPIXELS_NONE, SUBPIXELS_BGR),
    lag: clamp(l.lag, 0, 0.95),
    viewAngle: clamp(l.viewAngle, 0, 1),
    edgeLight: clamp(l.edgeLight, -1, 1),
    uneven: clamp(l.uneven, 0, 1),
    banding: clamp(l.banding, 0, 1),
    unlit: clamp(l.unlit, 0, 1),
    shadow: clamp(l.shadow, 0, 1),
    grain: clamp(l.grain, 0, 1),
  };
}
