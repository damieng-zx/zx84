/**
 * Shell settings pump: pushes the persisted display/renderer settings (which the
 * shell owns, since it owns the `display`) into the active machine's renderer,
 * and hands each machine a read-only `SettingsView` so it can apply the settings
 * it cares about (palettes, volume, tape flags, …) via `applySettings`.
 */

import type { CapabilityGate, SettingsView } from '@/machines/machine.ts';
import * as settings from '@/store/settings.ts';
import { MASK_LCD, RAW_LOOK, TUBE_FLAT, type ScreenLook } from '@/display/look.ts';
import { ALL_SHADES, DITHER_NONE, panelColors, responseLag } from '@/display/lcd.ts';
import { NEUTRAL_KELVIN } from '@/display/white-point.ts';
import { parseBands } from '@/equalizer.ts';
import { phosphorTint } from '@/display/phosphor.ts';
import { packColors, Recolor } from '@/display/recolor.ts';
import { pickedPalette } from '@/store/palettes.ts';
import { machine } from '@/shell/context.ts';

/**
 * The settings a machine can read through its `SettingsView`, keyed by the
 * store's persistence keys.
 *
 * The catalogue in `store/settings` is the only listing of those keys: a setting
 * exposes a `get` there if a machine may read it, and this view serves exactly
 * those. There is no second table here to drift out of step — the earlier
 * hand-kept copy silently answered `fallback` for a key nobody had added to it,
 * which shipped four dead Hardware-pane options before a test caught it.
 */

/** Prefix families the view answers in addition to the literal settings: the
 *  per-machine-kind saved drive setup. */
const KEY_PREFIXES = ['drive-count:', 'drive-models:'] as const;

/**
 * Whether the view can answer `key`. A key this rejects is served as its
 * fallback, which is how a Hardware-pane option silently stops reaching its
 * machine — see `tests/shell/settings-view.test.ts`.
 */
export function settingsViewKnows(key: string): boolean {
  return settings.hasSignal(key)
    || KEY_PREFIXES.some(prefix => key.startsWith(prefix));
}

/** The value of a setting, read reactively (call inside a tracking scope). */
function readSetting(key: string): unknown {
  return settings.hasSignal(key) ? settings.settingValue(key) : undefined;
}

/** Whether a setting says its peripheral is fitted, reactively (call inside a
 *  tracking scope). Gates a machine capability on a user-fitted add-on — see
 *  `MachineUiCapabilities.requires`. A missing gate is open, and so is a gate
 *  the view cannot read: a capability must not disappear because its key was
 *  renamed. */
export function settingEnabled(gate: CapabilityGate | undefined): boolean {
  if (!gate) return true;
  const key = typeof gate === 'string' ? gate : gate.setting;
  if (!settingsViewKnows(key)) return true;
  const value = readSetting(key);
  // A choice control names the values that mean fitted; a switch is on/off.
  if (typeof gate === 'string' || !gate.when) return Boolean(value);
  return gate.when.includes(String(value));
}

export function buildSettingsView(): SettingsView {
  return {
    get<T>(key: string, fallback: T): T {
      // `drive-count:<kind>` is the number of built-in drives saved for a
      // machine kind; the machine's own default stands until one is chosen.
      if (key.startsWith('drive-count:')) {
        return (settings.savedDriveCount(key.slice('drive-count:'.length)) ?? fallback) as T;
      }
      // `drive-models:<kind>` is the list of drive models set up for a
      // machine kind (one per drive).
      if (key.startsWith('drive-models:')) {
        return (settings.savedDriveModels(key.slice('drive-models:'.length)) ?? fallback) as T;
      }
      return settingsViewKnows(key) ? (readSetting(key) as T) : fallback;
    },
  };
}

const refreshHz = (): number => machine?.refreshHz ?? 50;

/** Whether the monitor chosen is a flat panel. The Canvas renderer has none. */
export const lcdSelected = (): boolean => settings.renderer() === 'webgl' && settings.maskType() === MASK_LCD;

/** What only a tube has. */
function tubeLook(): Partial<ScreenLook> {
  return {
    phosphor: phosphorTint(settings.phosphor()),
    scanlines: settings.scanlines() / 100,
    maskPitch: settings.maskPitch() / 100,
    wires: settings.wires() / 100,
    wireCount: settings.wireCount(),
    glow: settings.glow() / 100,
    persistence: settings.persistence() / 100,
    convergence: settings.convergence() / 100,
    roll: settings.roll() / 100,
    curvature: settings.curvatureMode() === TUBE_FLAT ? 0 : settings.curvature() / 100,
    tubeShape: settings.curvatureMode(),
  };
}

/** What only a flat panel has. A plasma one makes its own light, so nothing
 *  about a backlight or a crystal applies to it. */
function panelLook(): Partial<ScreenLook> {
  const limited = settings.shades() < ALL_SHADES;
  const both: Partial<ScreenLook> = {
    shades: limited ? settings.shades() : 0,
    dither: limited ? settings.dither() : DITHER_NONE,
    invert: settings.invert() === 1,
    uneven: settings.uneven() / 100,
    banding: settings.banding() / 100,
    unlit: settings.unlit() / 100,
  };
  if (settings.panel() === 'plasma') {
    return {
      ...both,
      plasma: true,
      glow: settings.glow() / 100,
      whitePoint: NEUTRAL_KELVIN,
      blackLevel: 0,
    };
  }
  return {
    ...both,
    panel: panelColors(settings.panel()),
    subpixels: settings.subpixels(),
    lag: responseLag(settings.response(), refreshHz()),
    viewAngle: settings.viewAngle() / 100,
    edgeLight: settings.edgeLight() / 100,
    shadow: settings.shadow() / 100,
    grain: settings.grain() / 100,
  };
}

/** The look the Display and Monitor settings describe, in the renderer's units.
 *  A setting the pane is not showing has no say in it. */
function screenLook(ntsc: boolean): ScreenLook {
  return {
    ...RAW_LOOK,
    scalingMode: settings.scalingMode(),
    colorBlock: machine?.descriptor.screen.colorBlock ?? null,
    brightness: settings.brightness() / 50,
    contrast: settings.contrast() / 50,
    saturation: settings.saturation() / 50,
    gamma: 2 ** (settings.gamma() / 50),
    attrGrid: settings.attrGrid() / 100,
    signal: settings.signalType(),
    ntsc,
    carrier: machine?.colourCarrier ?? null,
    noise: settings.noise() / 100,
    crossTalk: settings.crossTalk() / 50,
    chromaNoise: settings.chromaNoise() / 100,
    ghost: settings.ghosting() / 100,
    detune: settings.detune() / 50,
    drive: settings.lightOutput() / 100,
    whitePoint: settings.whitePoint() * 100,
    blackLevel: settings.blackLevel() / 100,
    softness: settings.smoothing() / 100,
    mask: settings.maskType(),
    maskStrength: settings.maskStrength() / 100,
    ...(lcdSelected() ? panelLook() : tubeLook()),
  };
}

/** Frame rate separates the two TV systems: 50 Hz PAL, 60 Hz NTSC. */
const isNtsc = (): boolean => refreshHz() > 55;

/** Push the Monitor pane's settings, and nothing else, to the display. */
export function applyScreenLook(): void {
  machine?.display?.setLook(screenLook(isNtsc()));
  if (machine?.setFlatPanel?.(lcdSelected())) applyPalette();
}

/** The refresh rate the display's look was last checked against. */
let lookHz = 0;

/** Keep the TV system in step with a program that changes the field rate, as
 *  MSX2 software does through the V9938. Called once a frame. */
export function followRefreshRate(): void {
  const hz = refreshHz();
  if (hz === lookHz) return;
  lookHz = hz;
  applyScreenLook();
}

/** Push the Equalizer pane's settings, and nothing else, to the machine's sound. */
export function applyEqualizer(): void {
  machine?.setEqualizer({
    enabled: settings.eqEnabled(),
    preamp: settings.eqPreamp(),
    bands: parseBands(settings.eqBands()),
    swap: settings.eqSwap(),
    balance: settings.eqBalance(),
    crossfeed: settings.eqCrossfeed(),
    width: settings.eqWidth(),
  });
}

/** Kept while the colours stay the same, as this runs for every setting. */
let recolorFor = '';
let recolor: Recolor | null = null;

/** Told when the colours on show change, as text drawn over the picture has
 *  to be redrawn in them. */
let onColorsChanged = (): void => {};
export function whenColorsChange(fn: () => void): void { onColorsChanged = fn; }

/** Show the picture in the palette loaded for this machine, if there is one,
 *  else in the machine's own colours as its settings now have them. */
function applyPalette(): void {
  if (!machine) return;
  let changed = machine.refreshColors();
  const palette = pickedPalette(machine.kind);
  const hardware = palette ? machine.hardwareColors : undefined;
  const wanted = palette ? `${palette.colors.join()}/${hardware ? Array.from(hardware).join() : ''}` : '';
  if (wanted !== recolorFor) {
    recolorFor = wanted;
    changed = true;
    recolor = palette ? new Recolor(packColors(palette.colors), hardware) : null;
  }
  machine.setRecolor(recolor);
  machine.display?.setRecolor(recolor);
  if (changed) onColorsChanged();
}

/** Whether the palette loaded replaces this machine's colours one for one,
 *  rather than each with the closest it has. */
export const paletteInOrder = (): boolean => recolor?.inOrder ?? true;

/** The TEXT overlay's HTML in the colours the picture is shown in. */
export const recolorHtml = (html: string): string => recolor?.html(html) ?? html;

/** How the picture is curved on the canvas now, for turning a place on the canvas
 *  into a place in the picture. The plain canvas renderer draws no glass. */
export function screenCurve(): { curvature: number; tubeShape: number } {
  const { curvature, tubeShape } = screenLook(isNtsc());
  return { curvature: settings.renderer() === 'webgl' ? curvature : 0, tubeShape };
}

/**
 * Apply the shell-owned display/renderer settings to the active machine's
 * display, then push a SettingsView so the machine applies its own
 * (palette / volume / tape / scanline …) settings.
 */
export function applyDisplaySettings(): void {
  if (!machine) return;
  machine.setBorderSize(settings.borderSize() as 0 | 1 | 2);
  machine.setFrameBlend(settings.frameBlend());
  applyEqualizer();
  const d = machine.display;
  if (d) {
    d.setScale(settings.scale());
    d.setLook(screenLook(isNtsc()));
  }
  machine.setFlatPanel?.(lcdSelected());
  // Machine-specific settings (palettes, volume, AY mix, tape flags, scanline
  // accuracy, …) are the machine's own business — it reads them from the view.
  machine.applySettings?.(buildSettingsView());
  // Last, as which colours it replaces can depend on those.
  applyPalette();
}
