/**
 * Persisted display/sound/joystick settings as signals.
 *
 * Every persisted setting is declared once, in the `SETTINGS` catalogue below:
 * its default, the reset group (pane) whose Reset button clears it, and how a
 * stored string is coerced. The signal itself is declared further down and
 * registers under its catalogue key as it is created, so the reset path and the
 * shell's `SettingsView` both reach a value through that one key.
 *
 * Three hand-kept tables used to describe the same keys — the defaults, the
 * pane→key groups for Reset, and the shell's getter map — and drifted apart. A
 * setting is one catalogue entry now, and `settings.test.ts` proves the
 * catalogue, the signals and their defaults agree.
 */

import { batch, createSignal, createMemo, createRoot, type Signal } from 'solid-js';
import { getSaved, setSaved } from '@/store/persistence.ts';
import { parsePanel } from '@/display/lcd.ts';
import { parsePhosphor } from '@/display/phosphor.ts';
import { parseSignal } from '@/display/look.ts';
import { legacyAttributeMask, legacyMonitorSettings, type MonitorSettings } from '@/display/monitor-presets.ts';

/**
 * One persisted setting:
 *
 * - `def`  — the string a fresh install boots with (and what Reset writes back).
 * - `pane` — the reset group its pane selects.
 * - `kind` — how a stored string becomes the value: `number`, `bool` ('on'/'off')
 *             or `string` (verbatim).
 */
export interface SettingDef {
  readonly def: string;
  readonly pane: string;
  readonly kind: 'number' | 'bool' | 'string';
}

/** The one catalogue. Adding a setting is an entry here plus its signal below. */
export const SETTINGS = {
  // ── display
  'scale': { def: '2', pane: 'display', kind: 'number' },
  'scaling-mode': { def: '0', pane: 'display', kind: 'number' },
  'border-size': { def: '1', pane: 'display', kind: 'number' },
  'color-map': { def: 'measured', pane: 'display', kind: 'string' },
  'cpc-color-map': { def: 'gate-array', pane: 'display', kind: 'string' },
  'c64-color-map': { def: 'lemon64', pane: 'display', kind: 'string' },
  'msx-color-map': { def: 'pal', pane: 'display', kind: 'string' },
  'vic20-color-map': { def: 'mike', pane: 'display', kind: 'string' },
  'einstein-color-map': { def: 'accurate', pane: 'display', kind: 'string' },
  'bbc-color-map': { def: 'pal', pane: 'display', kind: 'string' },
  'apple2-video': { def: 'ntsc', pane: 'display', kind: 'string' },
  'apple3-video': { def: 'color', pane: 'display', kind: 'string' },
  'atari-vbxe-aspect': { def: 'square', pane: 'display', kind: 'string' },
  'atari-color-map': { def: 'tv', pane: 'display', kind: 'string' },
  'dragon-artifact': { def: 'red-blue', pane: 'display', kind: 'string' },
  'coco-artifact': { def: 'red-blue', pane: 'display', kind: 'string' },
  'dragon-fdc': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'coco-fdc': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'coco3-monitor': { def: 'cmp', pane: 'display', kind: 'string' },
  'coco3-512k': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'ti99-32k': { def: 'on', pane: 'peripherals', kind: 'bool' },
  'ti99-speech': { def: 'on', pane: 'peripherals', kind: 'bool' },
  'ti99-disk': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'ti99-cartridge': { def: 'extended-basic', pane: 'hardware', kind: 'string' },
  'thomson-basic-cartridge': { def: 'on', pane: 'peripherals', kind: 'bool' },
  'thomson-game-extension': { def: 'on', pane: 'peripherals', kind: 'bool' },
  'thomson-ram-64k': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'thomson-disk': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'scanline-accuracy': { def: 'high', pane: 'display', kind: 'string' },
  // Show each frame blended with the one before (GigaScreen, interlace, flicker).
  'frame-blend': { def: 'off', pane: 'display', kind: 'bool' },

  // ── monitor
  'brightness': { def: '0', pane: 'monitor', kind: 'number' },
  'contrast': { def: '50', pane: 'monitor', kind: 'number' },
  'saturation': { def: '50', pane: 'monitor', kind: 'number' },
  'gamma': { def: '0', pane: 'monitor', kind: 'number' },
  'attr-grid': { def: '0', pane: 'monitor', kind: 'number' },
  'smoothing': { def: '0', pane: 'monitor', kind: 'number' },
  'curvature': { def: '0', pane: 'monitor', kind: 'number' },
  'scanlines': { def: '0', pane: 'monitor', kind: 'number' },
  'mask-type': { def: '0', pane: 'monitor', kind: 'number' },
  'mask-strength': { def: '60', pane: 'monitor', kind: 'number' },
  // Hundredths of a millimetre.
  'mask-pitch': { def: '42', pane: 'monitor', kind: 'number' },
  'wires': { def: '12', pane: 'monitor', kind: 'number' },
  'wire-count': { def: '1', pane: 'monitor', kind: 'number' },
  'curvature-mode': { def: '-1', pane: 'monitor', kind: 'number' },
  'light-output': { def: '100', pane: 'monitor', kind: 'number' },
  // Hundreds of kelvin.
  'white-point': { def: '65', pane: 'monitor', kind: 'number' },
  'black-level': { def: '0', pane: 'monitor', kind: 'number' },
  'glow': { def: '0', pane: 'monitor', kind: 'number' },
  'persistence': { def: '0', pane: 'monitor', kind: 'number' },
  'convergence': { def: '0', pane: 'monitor', kind: 'number' },
  'roll': { def: '0', pane: 'monitor', kind: 'number' },
  'signal': { def: 'rgb', pane: 'monitor', kind: 'string' },
  'noise': { def: '0', pane: 'monitor', kind: 'number' },
  'cross-talk': { def: '50', pane: 'monitor', kind: 'number' },
  'chroma-noise': { def: '0', pane: 'monitor', kind: 'number' },
  'ghosting': { def: '20', pane: 'monitor', kind: 'number' },
  'detune': { def: '0', pane: 'monitor', kind: 'number' },
  'phosphor': { def: 'color', pane: 'monitor', kind: 'string' },
  'panel': { def: 'color', pane: 'monitor', kind: 'string' },
  'invert': { def: '0', pane: 'monitor', kind: 'number' },
  'subpixels': { def: '0', pane: 'monitor', kind: 'number' },
  // Milliseconds.
  'response': { def: '0', pane: 'monitor', kind: 'number' },
  'view-angle': { def: '0', pane: 'monitor', kind: 'number' },
  'edge-light': { def: '0', pane: 'monitor', kind: 'number' },
  'uneven': { def: '0', pane: 'monitor', kind: 'number' },
  'unlit': { def: '0', pane: 'monitor', kind: 'number' },
  'shadow': { def: '0', pane: 'monitor', kind: 'number' },
  'grain': { def: '0', pane: 'monitor', kind: 'number' },
  // ALL_SHADES (display/lcd.ts).
  'shades': { def: '17', pane: 'monitor', kind: 'number' },
  'dither': { def: '0', pane: 'monitor', kind: 'number' },
  'banding': { def: '0', pane: 'monitor', kind: 'number' },
  // The monitor last picked (store/monitors.ts); the settings above decide.
  'monitor-choice': { def: '', pane: 'monitor', kind: 'string' },

  // Which groups of controls the Monitor pane shows behind its presets.
  'monitor-open': { def: '', pane: 'misc', kind: 'string' },

  // ── sound
  'volume': { def: '70', pane: 'sound', kind: 'number' },
  'beeper-volume': { def: '100', pane: 'sound', kind: 'number' },
  'psg-volume': { def: '100', pane: 'sound', kind: 'number' },
  'ay-stereo': { def: 'ABC', pane: 'sound', kind: 'string' },
  'sn-stereo': { def: 'MONO', pane: 'sound', kind: 'string' },
  'ay-antialias': { def: 'bandlimited', pane: 'sound', kind: 'string' },
  'specdrum-volume': { def: '100', pane: 'sound', kind: 'number' },
  'uspeech-volume': { def: '100', pane: 'sound', kind: 'number' },
  'einstein-speech-volume': { def: '100', pane: 'sound', kind: 'number' },
  'saa1099-volume': { def: '100', pane: 'sound', kind: 'number' },
  'scc-volume': { def: '100', pane: 'sound', kind: 'number' },
  'dac-volume': { def: '100', pane: 'sound', kind: 'number' },
  'c64-sid': { def: '6581', pane: 'sound', kind: 'string' },

  // ── analyzer
  'analyzer-style': { def: 'sonySeq711', pane: 'analyzer', kind: 'string' },
  'analyzer-channels': { def: 'stereo', pane: 'analyzer', kind: 'string' },
  'analyzer-labels': { def: 'on', pane: 'analyzer', kind: 'bool' },
  'analyzer-peaks': { def: 'on', pane: 'analyzer', kind: 'bool' },
  'analyzer-mirror': { def: 'none', pane: 'analyzer', kind: 'string' },
  'analyzer-glow': { def: '10', pane: 'analyzer', kind: 'number' },
  'analyzer-boost': { def: '1.1', pane: 'analyzer', kind: 'number' },
  'analyzer-gain': { def: '1', pane: 'analyzer', kind: 'number' },

  // ── equalizer
  'eq-enabled': { def: 'off', pane: 'equalizer', kind: 'bool' },
  'eq-preamp': { def: '0', pane: 'equalizer', kind: 'number' },
  'eq-bands': { def: '0,0,0,0,0,0,0,0,0,0', pane: 'equalizer', kind: 'string' },
  'eq-swap': { def: 'off', pane: 'equalizer', kind: 'bool' },
  'eq-balance': { def: '0', pane: 'equalizer', kind: 'number' },
  'eq-crossfeed': { def: '0', pane: 'equalizer', kind: 'number' },
  'eq-width': { def: '100', pane: 'equalizer', kind: 'number' },

  // ── joystick
  'joy-p1': { def: 'kempston', pane: 'joystick', kind: 'string' },
  'joy-p2': { def: 'sinclair2', pane: 'joystick', kind: 'string' },
  'joy-map-p1': { def: 'none', pane: 'joystick', kind: 'string' },
  'joy-map-p2': { def: 'none', pane: 'joystick', kind: 'string' },

  // ── light gun / pen
  // The one plugged in: an id from MachineUiCapabilities.lightSensorTypes, or none.
  'light-sensor': { def: 'none', pane: 'peripherals', kind: 'string' },

  // ── font
  'font': { def: '', pane: 'font', kind: 'string' },

  // ── text
  'ocr-font': { def: 'JetBrains Mono', pane: 'text', kind: 'string' },
  'ocr-line-height': { def: '100', pane: 'text', kind: 'number' },
  'ocr-tracking': { def: '0', pane: 'text', kind: 'number' },
  'ocr-offset-x': { def: '3', pane: 'text', kind: 'number' },
  'ocr-offset-y': { def: '3', pane: 'text', kind: 'number' },
  'ocr-scale-x': { def: '100', pane: 'text', kind: 'number' },
  'ocr-scale-y': { def: '100', pane: 'text', kind: 'number' },

  // ── drive
  'disk-sound-a': { def: 'on', pane: 'drive', kind: 'bool' },
  'disk-sound-b': { def: 'on', pane: 'drive', kind: 'bool' },
  'write-protect-a': { def: 'off', pane: 'drive', kind: 'bool' },
  'write-protect-b': { def: 'off', pane: 'drive', kind: 'bool' },
  'drive-b-force-ready': { def: 'off', pane: 'drive', kind: 'bool' },
  'disk-real-timing': { def: 'off', pane: 'drive', kind: 'bool' },
  'disk-sound-c': { def: 'on', pane: 'drive', kind: 'bool' },
  'disk-sound-d': { def: 'on', pane: 'drive', kind: 'bool' },
  'write-protect-c': { def: 'off', pane: 'drive', kind: 'bool' },
  'write-protect-d': { def: 'off', pane: 'drive', kind: 'bool' },
  'drive-counts': { def: '{}', pane: 'drive', kind: 'string' },
  'drive-models': { def: '{}', pane: 'drive', kind: 'string' },

  // ── tape
  'tape-auto-rewind': { def: 'on', pane: 'tape', kind: 'bool' },
  'tape-collapse-blocks': { def: 'on', pane: 'tape', kind: 'bool' },
  'tape-instant-rom': { def: 'on', pane: 'tape', kind: 'bool' },
  'tape-turbo-load': { def: 'on', pane: 'tape', kind: 'bool' },
  'tape-edge-load': { def: 'on', pane: 'tape', kind: 'bool' },
  'tape-sound': { def: 'on', pane: 'tape', kind: 'bool' },

  // ── hardware
  'sam-ram': { def: '512k', pane: 'hardware', kind: 'string' },
  'sam-one-meg': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'multiface': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'vtx5000': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'specdrum': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'saa1099': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'ulaplus': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'spectrum-issue2': { def: 'off', pane: 'hardware', kind: 'bool' },
  'atari-vbxe': { def: 'none', pane: 'peripherals', kind: 'string' },
  'atari-firmware': { def: 'altirra', pane: 'hardware', kind: 'string' },
  'atari5200-firmware': { def: 'atari', pane: 'hardware', kind: 'string' },
  'atari2600-tv': { def: 'auto', pane: 'hardware', kind: 'string' },
  'atari2600-controllers': { def: 'joysticks', pane: 'hardware', kind: 'string' },
  'atari2600-boards': { def: '', pane: 'hardware', kind: 'string' },
  'atari2600-bw': { def: 'off', pane: 'hardware', kind: 'bool' },
  'atari2600-left-a': { def: 'off', pane: 'hardware', kind: 'bool' },
  'atari2600-right-a': { def: 'off', pane: 'hardware', kind: 'bool' },
  'cpc-parados': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'cpc-crtc-type': { def: '0', pane: 'hardware', kind: 'string' },
  'cpc-ram-expansion': { def: 'none', pane: 'peripherals', kind: 'string' },
  'cpc-ddi1': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'cpc-manufacturer': { def: 'amstrad', pane: 'hardware', kind: 'string' },
  'cpc-refresh': { def: '50', pane: 'hardware', kind: 'string' },
  'plusd': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'interface1': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'betadisk': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'uspeech': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'einstein-speech': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'einstein-xtaldos': { def: 'on', pane: 'hardware', kind: 'bool' },
  'trs80-ldos': { def: 'off', pane: 'hardware', kind: 'bool' },
  'mz80-basic': { def: 'off', pane: 'hardware', kind: 'bool' },
  'trs80-ram': { def: 'auto', pane: 'hardware', kind: 'string' },
  'trs80-expansion': { def: 'off', pane: 'hardware', kind: 'bool' },
  'trs80-lowercase': { def: 'off', pane: 'hardware', kind: 'bool' },
  'mtx-cpm': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'mtx-80-column': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'mtx-512k-ram': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'mtx-floppy': { def: 'on', pane: 'peripherals', kind: 'bool' },
  'osborne-cpm': { def: 'on', pane: 'hardware', kind: 'bool' },
  'osborne-double-density': { def: 'on', pane: 'peripherals', kind: 'bool' },
  'msx-floppy': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'sc3000-sf7000': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'bbc-disk-system': { def: '1770', pane: 'peripherals', kind: 'string' },
  'bbc-swr': { def: '0', pane: 'peripherals', kind: 'string' },
  'bbc-second-processor': { def: 'none', pane: 'peripherals', kind: 'string' },
  'bbc-master-second-processor': { def: 'none', pane: 'peripherals', kind: 'string' },
  'bbc-plus-ram': { def: '128', pane: 'hardware', kind: 'string' },
  'electron-plus1': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'electron-plus3': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'electron-dfs': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'lynx-fdc': { def: 'on', pane: 'peripherals', kind: 'bool' },
  'pcw-60hz': { def: 'off', pane: 'hardware', kind: 'bool' },
  'apple2-disk2': { def: 'on', pane: 'peripherals', kind: 'bool' },
  'apple3-ram': { def: '256', pane: 'hardware', kind: 'string' },
  'c64-drive': { def: 'on', pane: 'peripherals', kind: 'bool' },
  'vic20-ram': { def: 'none', pane: 'peripherals', kind: 'string' },
  'vic20-blk5': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'vic20-drive': { def: 'on', pane: 'peripherals', kind: 'bool' },
  'c128-drive': { def: 'on', pane: 'peripherals', kind: 'bool' },
  'c128-vdc-ram': { def: '16k', pane: 'hardware', kind: 'string' },
  'c128-vdc-chip': { def: 'r8', pane: 'hardware', kind: 'string' },
  'c128-display': { def: 'auto', pane: 'hardware', kind: 'string' },
  'pet-drive': { def: 'on', pane: 'peripherals', kind: 'bool' },
  'pet-ram': { def: '8k', pane: 'hardware', kind: 'string' },
  'pet-64k-board': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'plus4-drive': { def: 'on', pane: 'peripherals', kind: 'bool' },
  'plus4-expansion': { def: 'none', pane: 'peripherals', kind: 'string' },
  'apple2-langcard': { def: 'on', pane: 'peripherals', kind: 'bool' },
  'apple2-joystick': { def: 'on', pane: 'peripherals', kind: 'bool' },
  'apple2-mockingboard': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'apple2-80col': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'apple2e-80col': { def: 'on', pane: 'peripherals', kind: 'bool' },
  'apple1-ram': { def: '8k', pane: 'hardware', kind: 'string' },
  'apple1-basic-ram': { def: 'on', pane: 'peripherals', kind: 'bool' },
  'apple1-aci': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'atom-ram': { def: '12k', pane: 'hardware', kind: 'string' },
  'oric-microdisc': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'enterprise-exdos': { def: 'on', pane: 'peripherals', kind: 'bool' },
  'colecovision-expansion': { def: 'auto', pane: 'peripherals', kind: 'string' },
  'colecovision-controllers': { def: 'auto', pane: 'peripherals', kind: 'string' },
  'zx8x-16k-ram': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'zx81-udg-ram': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'zx81-udg128-ram': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'zx81-wrx-hires': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'zx81-memotech-hrg': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'zx81-quicksilva-hrg': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'zx81-zx-printer': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'zx81-chroma81': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'zx8x-zonx': { def: 'off', pane: 'peripherals', kind: 'bool' },
  'zx8x-vsync-sound': { def: 'off', pane: 'hardware', kind: 'bool' },
  'ace-ram-pack': { def: '48k', pane: 'peripherals', kind: 'string' },

  // ── misc (not reset by any pane)
  'renderer': { def: 'webgl', pane: 'misc', kind: 'string' },
  'pause-on-blur': { def: 'on', pane: 'misc', kind: 'bool' },
  'library-notice': { def: 'on', pane: 'misc', kind: 'bool' },
} satisfies Record<string, SettingDef>;

type SettingKey = keyof typeof SETTINGS;
const D = (k: SettingKey): string => SETTINGS[k].def;

/** A module-level signal, created in its own root so it outlives any component. */
const signal = <T>(initial: T): Signal<T> => createRoot(() => createSignal(initial));

/**
 * The signal behind each catalogue key, filled in as the signals below are
 * created. The catalogue is therefore pure data — it can be read before any
 * signal exists — and everything else reaches a value through `settingValue` /
 * `setFlagSetting` / the shell's view, never through its own copy of the wiring.
 */
const SIGNALS = new Map<string, { get: () => unknown; set: (value: unknown) => void }>();

/** Create a stored setting's signal and register it under its catalogue key. */
function setting<T>(key: SettingKey, initial: T): Signal<T> {
  const sig = signal(initial);
  SIGNALS.set(key, {
    get: sig[0] as () => unknown,
    set: sig[1] as (value: unknown) => void,
  });
  return sig;
}

// ── Display settings ────────────────────────────────────────────────────

function getSavedNumber(key: string, fallback: string): number {
  const n = Number(getSaved(key, fallback));
  // A corrupted localStorage entry (older build, manual edit, future bug)
  // would otherwise leak NaN into renderers, audio mixing, etc. Treat any
  // non-finite parse as if the key were absent.
  return Number.isFinite(n) ? n : Number(fallback);
}

/** A setting's saved value, or its default. */
const savedText = (key: SettingKey): string => getSaved(key, D(key));
const savedNumber = (key: SettingKey): number => getSavedNumber(key, D(key));
/** An on/off setting, stored as the strings 'on' / 'off'. */
const savedFlag = (key: SettingKey): boolean => savedText(key) === 'on';

// The chosen monitor used to be stored by name beside the values it had set.
// Give a saved one its present values, once; nothing reads the name after that.
const legacyMonitor = getSaved('monitor', '');
if (legacyMonitor) {
  setSaved('monitor', '');
  for (const [key, value] of Object.entries(legacyMonitorSettings(legacyMonitor) ?? {})) {
    setSaved(key, String(value));
  }
}

const legacyMask = legacyAttributeMask(savedNumber('mask-type'), savedNumber('mask-strength'));
for (const [key, value] of Object.entries(legacyMask ?? {})) setSaved(key, String(value));

export const [scale, setScale] = setting('scale', savedNumber('scale'));
export const [brightness, setBrightness] = setting('brightness', savedNumber('brightness'));
export const [contrast, setContrast] = setting('contrast', savedNumber('contrast'));
export const [saturation, setSaturation] = setting('saturation', savedNumber('saturation'));
export const [gamma, setGamma] = setting('gamma', savedNumber('gamma'));
export const [attrGrid, setAttrGrid] = setting('attr-grid', savedNumber('attr-grid'));
export const [smoothing, setSmoothing] = setting('smoothing', savedNumber('smoothing'));
export const [curvature, setCurvature] = setting('curvature', savedNumber('curvature'));
export const [scanlines, setScanlines] = setting('scanlines', savedNumber('scanlines'));
export const [maskType, setMaskType] = setting('mask-type', savedNumber('mask-type'));
export const [maskStrength, setMaskStrength] = setting('mask-strength', savedNumber('mask-strength'));
export const [maskPitch, setMaskPitch] = setting('mask-pitch', savedNumber('mask-pitch'));
export const [wires, setWires] = setting('wires', savedNumber('wires'));
export const [wireCount, setWireCount] = setting('wire-count', savedNumber('wire-count'));
export const [lightOutput, setLightOutput] = setting('light-output', savedNumber('light-output'));
export const [whitePoint, setWhitePoint] = setting('white-point', savedNumber('white-point'));
export const [blackLevel, setBlackLevel] = setting('black-level', savedNumber('black-level'));
export const [glow, setGlow] = setting('glow', savedNumber('glow'));
export const [persistence, setPersistence] = setting('persistence', savedNumber('persistence'));
export const [convergence, setConvergence] = setting('convergence', savedNumber('convergence'));
export const [roll, setRoll] = setting('roll', savedNumber('roll'));
export const [signalType, setSignalType] = setting('signal', parseSignal(savedText('signal')));
export const [curvatureMode, setCurvatureMode] = setting('curvature-mode', savedNumber('curvature-mode'));
export const [noise, setNoise] = setting('noise', savedNumber('noise'));
export const [crossTalk, setCrossTalk] = setting('cross-talk', savedNumber('cross-talk'));
export const [chromaNoise, setChromaNoise] = setting('chroma-noise', savedNumber('chroma-noise'));
export const [ghosting, setGhosting] = setting('ghosting', savedNumber('ghosting'));
export const [detune, setDetune] = setting('detune', savedNumber('detune'));
// What browsers may have saved that is no longer offered: HQ2x to HQ4x, and the
// SAA5050 rounding.
const DROPPED_UPSCALERS = [1, 2, 3, 6];
const savedScalingMode = savedNumber('scaling-mode');
export const [scalingMode, setScalingMode] = setting('scaling-mode', DROPPED_UPSCALERS.includes(savedScalingMode) ? 0 : savedScalingMode);

// The Apple II's old 'green' video mode is now the generic green phosphor over its
// mono picture: migrate the saved choice once.
const legacyApple2Green = getSaved('apple2-video', '') === 'green';
if (legacyApple2Green) {
  setSaved('apple2-video', 'mono');
  if (getSaved('phosphor', '') === '') setSaved('phosphor', 'green');
}

/** The groups of Monitor sliders left unfolded, by name with spaces between. */
export const [monitorOpen, setMonitorOpen] = setting('monitor-open', savedText('monitor-open'));
export const [monitorChoice, setMonitorChoice] = setting('monitor-choice', savedText('monitor-choice'));
export const [phosphor, setPhosphor] = setting('phosphor', parsePhosphor(savedText('phosphor')));
export const [panel, setPanel] = setting('panel', parsePanel(savedText('panel')));
export const [subpixels, setSubpixels] = setting('subpixels', savedNumber('subpixels'));
export const [response, setResponse] = setting('response', savedNumber('response'));
export const [viewAngle, setViewAngle] = setting('view-angle', savedNumber('view-angle'));
export const [edgeLight, setEdgeLight] = setting('edge-light', savedNumber('edge-light'));
export const [invert, setInvert] = setting('invert', savedNumber('invert'));
export const [uneven, setUneven] = setting('uneven', savedNumber('uneven'));
export const [unlit, setUnlit] = setting('unlit', savedNumber('unlit'));
export const [shadow, setShadow] = setting('shadow', savedNumber('shadow'));
export const [grain, setGrain] = setting('grain', savedNumber('grain'));
export const [shades, setShades] = setting('shades', savedNumber('shades'));
export const [dither, setDither] = setting('dither', savedNumber('dither'));
export const [banding, setBanding] = setting('banding', savedNumber('banding'));
export const [borderSize, setBorderSize] = setting('border-size', savedNumber('border-size'));
export const [renderer, setRenderer] = setting('renderer', savedText('renderer') as 'webgl' | 'canvas');

// Runtime-only: cleared when WebGL context creation fails so the UI can
// hide the option and emulator.ts can avoid retrying.
export const [webglAvailable, setWebglAvailable] = signal(true);
export const [colorMap, setColorMap] = setting('color-map', savedText('color-map'));
export const [cpcColorMap, setCpcColorMap] = setting('cpc-color-map', savedText('cpc-color-map') as 'basic' | 'gate-array' | 'asic' | 'cpcec' | 'magazine');
/** The VIC-II's colours, on the C64 and the C128's 40-column screen. */
export const [c64ColorMap, setC64ColorMap] = setting('c64-color-map', savedText('c64-color-map'));
export const [msxColorMap, setMsxColorMap] = setting('msx-color-map', savedText('msx-color-map') as 'pal' | 'ntsc' | 'damieng' | 'magazine');
export const [vic20ColorMap, setVic20ColorMap] = setting('vic20-color-map', savedText('vic20-color-map'));

export const [einsteinColorMap, setEinsteinColorMap] = setting('einstein-color-map', savedText('einstein-color-map') as 'mame' | 'accurate' | 'naive' | 'damieng' | 'magazine');

/** Atari palette id (see machines/atari/palette.ts); the machine falls back
 *  to its region's default for an id that region does not offer. */
export const [atariVbxe, setAtariVbxe] = setting('atari-vbxe', savedText('atari-vbxe'));
export const [atariVbxeAspect, setAtariVbxeAspect] = setting('atari-vbxe-aspect', savedText('atari-vbxe-aspect'));
export const [atariColorMap, setAtariColorMap] = setting('atari-color-map', savedText('atari-color-map'));
/** Whose firmware the Atari computers start with, and the 5200: 'atari' or
 *  'altirra' (see machines/atari/models.ts). */
export const [atariFirmware, setAtariFirmware] = setting('atari-firmware', savedText('atari-firmware'));
export const [atari5200Firmware, setAtari5200Firmware] = setting('atari5200-firmware', savedText('atari5200-firmware'));
/** The Atari 2600's TV standard ('auto' is the program's), what is in its two
 *  ports, the cartridge boards chosen by hand (machines/atari2600/detect.ts),
 *  and the console's three levers. */
export const [atari2600Tv, setAtari2600Tv] = setting('atari2600-tv', savedText('atari2600-tv'));
export const [atari2600Controllers, setAtari2600Controllers] = setting('atari2600-controllers', savedText('atari2600-controllers'));
export const [atari2600Boards, setAtari2600Boards] = setting('atari2600-boards', savedText('atari2600-boards'));
export const [atari2600Bw, setAtari2600Bw] = setting('atari2600-bw', savedFlag('atari2600-bw'));
export const [atari2600LeftA, setAtari2600LeftA] = setting('atari2600-left-a', savedFlag('atari2600-left-a'));
export const [atari2600RightA, setAtari2600RightA] = setting('atari2600-right-a', savedFlag('atari2600-right-a'));
/** SAM Coupé internal RAM. */
export const [samRam, setSamRam] = setting('sam-ram', savedText('sam-ram') as '256k' | '512k');
export const [samOneMeg, setSamOneMeg] = setting('sam-one-meg', savedFlag('sam-one-meg'));
/** CoCo NTSC artifact colours in PMODE 4 (see machines/coco/video.ts). */
export const [cocoArtifact, setCocoArtifact] = setting('coco-artifact', savedText('coco-artifact'));
export const [dragonArtifact, setDragonArtifact] = setting('dragon-artifact', savedText('dragon-artifact'));
export const [dragonFdc, setDragonFdc] = setting('dragon-fdc', savedFlag('dragon-fdc'));
export const [cocoFdc, setCocoFdc] = setting('coco-fdc', savedFlag('coco-fdc'));
export const [coco3Monitor, setCoco3Monitor] = setting('coco3-monitor', savedText('coco3-monitor'));
export const [thomsonBasicCartridge, setThomsonBasicCartridge] = setting('thomson-basic-cartridge', savedFlag('thomson-basic-cartridge'));
export const [thomsonGameExtension, setThomsonGameExtension] = setting('thomson-game-extension', savedFlag('thomson-game-extension'));
export const [thomsonRam64k, setThomsonRam64k] = setting('thomson-ram-64k', savedFlag('thomson-ram-64k'));
export const [thomsonDisk, setThomsonDisk] = setting('thomson-disk', savedFlag('thomson-disk'));
export const [coco3Ram512k, setCoco3Ram512k] = setting('coco3-512k', savedFlag('coco3-512k'));
export const [ti99Ram32k, setTi99Ram32k] = setting('ti99-32k', savedFlag('ti99-32k'));
export const [ti99Speech, setTi99Speech] = setting('ti99-speech', savedFlag('ti99-speech'));
export const [ti99Disk, setTi99Disk] = setting('ti99-disk', savedFlag('ti99-disk'));
/** TI-99/4A: what is in the cartridge port while the user has nothing in it
 *  (machines/ti99/disk-cartridges.ts), or 'none'. */
export const [ti99Cartridge, setTi99Cartridge] = setting('ti99-cartridge', savedText('ti99-cartridge'));
export const [scanlineAccuracy, setScanlineAccuracy] = setting('scanline-accuracy', savedText('scanline-accuracy') as 'high' | 'mid' | 'low');
/** Blend each frame with the one before (see machines/shared/frame-blend.ts). */
export const [frameBlend, setFrameBlend] = setting('frame-blend', savedFlag('frame-blend'));

// ── Sound settings ──────────────────────────────────────────────────────

export const [volume, setVolume] = setting('volume', savedNumber('volume'));

/**
 * A device volume saved by this build, else one derived from the old single
 * Beep↔PSG balance slider ('ay-mix', 0 = all beeper … 100 = all PSG) that the
 * per-device sliders replaced, so a balance the user had set carries over. The
 * old centre kept both at unity and each end faded the other out, hence the
 * `fromBalance` mappings below.
 */
function getSavedVolume(key: SettingKey, fromBalance?: (mix: number) => number): number {
  if (getSaved(key, '') !== '') return getSavedNumber(key, D(key));
  const legacy = getSaved('ay-mix', '');
  const mix = Number(legacy);
  if (fromBalance && legacy !== '' && Number.isFinite(mix)) {
    return Math.round(Math.min(100, Math.max(0, fromBalance(Math.min(100, Math.max(0, mix))))));
  }
  return Number(D(key));
}

export const [beeperVolume, setBeeperVolume] = setting('beeper-volume', getSavedVolume('beeper-volume', (m) => 2 * (100 - m)));
export const [psgVolume, setPsgVolume] = setting('psg-volume', getSavedVolume('psg-volume', (m) => 2 * m));
export const [ayStereo, setAyStereo] = setting('ay-stereo', savedText('ay-stereo'));
export const [snStereo, setSnStereo] = setting('sn-stereo', savedText('sn-stereo'));

export const [ayAntialias, setAyAntialias] = setting('ay-antialias', savedText('ay-antialias'));
export const [specdrumVolume, setSpecdrumVolume] = setting('specdrum-volume', savedNumber('specdrum-volume'));
export const [uspeechVolume, setUspeechVolume] = setting('uspeech-volume', savedNumber('uspeech-volume'));
export const [einsteinSpeechVolume, setEinsteinSpeechVolume] = setting('einstein-speech-volume', savedNumber('einstein-speech-volume'));
export const [saa1099Volume, setSaa1099Volume] = setting('saa1099-volume', savedNumber('saa1099-volume'));
export const [sccVolume, setSccVolume] = setting('scc-volume', savedNumber('scc-volume'));
export const [dacVolume, setDacVolume] = setting('dac-volume', savedNumber('dac-volume'));

/** Per-device Sound-pane volume signals, keyed by the setting a machine
 *  descriptor names in `soundDevices[].volumeSetting` — so the generic pane
 *  can drive a slider from the descriptor without knowing which device it is. */
export const DEVICE_VOLUMES: Readonly<Record<string, readonly [() => number, (v: number) => void]>> = {
  'beeper-volume': [beeperVolume, setBeeperVolume],
  'psg-volume': [psgVolume, setPsgVolume],
  'specdrum-volume': [specdrumVolume, setSpecdrumVolume],
  'uspeech-volume': [uspeechVolume, setUspeechVolume],
  'einstein-speech-volume': [einsteinSpeechVolume, setEinsteinSpeechVolume],
  'saa1099-volume': [saa1099Volume, setSaa1099Volume],
  'scc-volume': [sccVolume, setSccVolume],
  'dac-volume': [dacVolume, setDacVolume],
};

// ── Spectrum analyzer settings ──────────────────────────────────────────

/** Style id (see ui/analyzer/styles.ts). */
export const [analyzerStyleId, setAnalyzerStyleId] = setting('analyzer-style', savedText('analyzer-style'));
/** 'stereo', 'mono', 'chip' (bars for each of the sound chip's channels) or 'all'
 *  (and for the beeper and anything else). See ui/analyzer/channels.ts. */
export const [analyzerChannels, setAnalyzerChannels] = setting('analyzer-channels', savedText('analyzer-channels'));
export const [analyzerLabels, setAnalyzerLabels] = setting('analyzer-labels', savedFlag('analyzer-labels'));
export const [analyzerPeaks, setAnalyzerPeaks] = setting('analyzer-peaks', savedFlag('analyzer-peaks'));
/** Which channels run high to low: 'none', 'left', 'right' or 'both'. */
export const [analyzerMirror, setAnalyzerMirror] = setting('analyzer-mirror', savedText('analyzer-mirror'));
export const [analyzerGlow, setAnalyzerGlow] = setting('analyzer-glow', savedNumber('analyzer-glow'));
/** Treble lift in dB per octave. */
export const [analyzerBoost, setAnalyzerBoost] = setting('analyzer-boost', savedNumber('analyzer-boost'));
export const [analyzerGain, setAnalyzerGain] = setting('analyzer-gain', savedNumber('analyzer-gain'));

// ── Equalizer settings (see src/equalizer.ts for the units) ─────────────

export const [eqEnabled, setEqEnabled] = setting('eq-enabled', savedFlag('eq-enabled'));
export const [eqPreamp, setEqPreamp] = setting('eq-preamp', savedNumber('eq-preamp'));
/** The ten gains with commas between; read them with `parseBands`. */
export const [eqBands, setEqBands] = setting('eq-bands', savedText('eq-bands'));
export const [eqSwap, setEqSwap] = setting('eq-swap', savedFlag('eq-swap'));
export const [eqBalance, setEqBalance] = setting('eq-balance', savedNumber('eq-balance'));
export const [eqCrossfeed, setEqCrossfeed] = setting('eq-crossfeed', savedNumber('eq-crossfeed'));
export const [eqWidth, setEqWidth] = setting('eq-width', savedNumber('eq-width'));

// ── Joystick settings ───────────────────────────────────────────────────

export const [joyP1, setJoyP1] = setting('joy-p1', savedText('joy-p1'));
export const [joyP2, setJoyP2] = setting('joy-p2', savedText('joy-p2'));
export const [joyMapP1, setJoyMapP1] = setting('joy-map-p1', savedText('joy-map-p1'));
export const [joyMapP2, setJoyMapP2] = setting('joy-map-p2', savedText('joy-map-p2'));

// ── Light gun or pen ────────────────────────────────────────────────────

export const [lightSensor, setLightSensor] = setting('light-sensor', savedText('light-sensor'));

// ── Gamepad configuration ───────────────────────────────────────────────

export type GamepadBinding =
  | { type: 'button'; index: number }
  | { type: 'axis'; index: number; direction: 'positive' | 'negative' };

export type GamepadConfig = {
  deadzone: number[]; // Neutral axis positions
  up: GamepadBinding;
  down: GamepadBinding;
  left: GamepadBinding;
  right: GamepadBinding;
  fire: GamepadBinding;
  /** The further fire buttons, bound only when the configuring machine had
   *  them (see `joystickFireButtons`). */
  fire2?: GamepadBinding;
  fire3?: GamepadBinding;
  fire4?: GamepadBinding;
};

function loadGamepadConfig(player: 1 | 2): GamepadConfig | null {
  try {
    const saved = getSaved(`gamepad-config-p${player}`, '');
    return saved ? JSON.parse(saved) : null;
  } catch {
    return null;
  }
}

export const [gamepadConfigP1, setGamepadConfigP1] = signal<GamepadConfig | null>(loadGamepadConfig(1));
export const [gamepadConfigP2, setGamepadConfigP2] = signal<GamepadConfig | null>(loadGamepadConfig(2));

export function saveGamepadConfig(player: 1 | 2, config: GamepadConfig): void {
  if (player === 1) {
    setGamepadConfigP1(config);
  } else {
    setGamepadConfigP2(config);
  }
  setSaved(`gamepad-config-p${player}`, JSON.stringify(config));
}

// ── Font settings ───────────────────────────────────────────────────────

export const [fontName, setFontName] = setting('font', savedText('font'));

// ── Text/OCR overlay settings ──────────────────────────────────────────

export const [ocrFont, setOcrFont] = setting('ocr-font', savedText('ocr-font'));
export const [ocrLineHeight, setOcrLineHeight] = setting('ocr-line-height', savedNumber('ocr-line-height'));
export const [ocrTracking, setOcrTracking] = setting('ocr-tracking', savedNumber('ocr-tracking'));
export const [ocrOffsetX, setOcrOffsetX] = setting('ocr-offset-x', savedNumber('ocr-offset-x'));
export const [ocrOffsetY, setOcrOffsetY] = setting('ocr-offset-y', savedNumber('ocr-offset-y'));
export const [ocrScaleX, setOcrScaleX] = setting('ocr-scale-x', savedNumber('ocr-scale-x'));
export const [ocrScaleY, setOcrScaleY] = setting('ocr-scale-y', savedNumber('ocr-scale-y'));

// ── Disk mode ───────────────────────────────────────────────────────────

export const [diskSoundA, setDiskSoundA] = setting('disk-sound-a', savedFlag('disk-sound-a'));
export const [diskSoundB, setDiskSoundB] = setting('disk-sound-b', savedFlag('disk-sound-b'));
export const [writeProtectA, setWriteProtectA] = setting('write-protect-a', savedFlag('write-protect-a'));
export const [writeProtectB, setWriteProtectB] = setting('write-protect-b', savedFlag('write-protect-b'));
export const [driveBForceReady, setDriveBForceReady] = setting('drive-b-force-ready', savedFlag('drive-b-force-ready'));
export const [diskRealTiming, setDiskRealTiming] = setting('disk-real-timing', savedFlag('disk-real-timing'));
export const [diskSoundC, setDiskSoundC] = setting('disk-sound-c', savedFlag('disk-sound-c'));
export const [diskSoundD, setDiskSoundD] = setting('disk-sound-d', savedFlag('disk-sound-d'));
export const [writeProtectC, setWriteProtectC] = setting('write-protect-c', savedFlag('write-protect-c'));
export const [writeProtectD, setWriteProtectD] = setting('write-protect-d', savedFlag('write-protect-d'));

// ── Tape settings ───────────────────────────────────────────────────────

export const [tapeAutoRewind, setTapeAutoRewind] = setting('tape-auto-rewind', savedFlag('tape-auto-rewind'));
export const [tapeCollapseBlocks, setTapeCollapseBlocks] = setting('tape-collapse-blocks', savedFlag('tape-collapse-blocks'));

// Persisted key strings are kept stable ('tape-instant-rom', 'tape-turbo-load')
// so existing saved prefs survive; only the signal names follow the UI wording:
// Fast ROM loading / Turbo while loading.
export const [tapeFastRom, setTapeFastRom] = setting('tape-instant-rom', savedFlag('tape-instant-rom'));
export const [tapeTurbo, setTapeTurbo] = setting('tape-turbo-load', savedFlag('tape-turbo-load'));
/** Edge loading: works within turbo, so it does nothing while that is off. */
export const [tapeEdgeLoad, setTapeEdgeLoad] = setting('tape-edge-load', savedFlag('tape-edge-load'));
export const [tapeSoundEnabled, setTapeSoundEnabled] = setting('tape-sound', savedFlag('tape-sound'));

// ── Multiface ────────────────────────────────────────────────────────

export const [multifaceEnabled, setMultifaceEnabled] = setting('multiface', savedFlag('multiface'));
export const [cpcParados, setCpcParados] = setting('cpc-parados', savedFlag('cpc-parados'));
/** CPC 464/664/6128 CRTC type, '0'-'3' (see machines/cpc/options.ts). */
export const [cpcCrtcType, setCpcCrtcType] = setting('cpc-crtc-type', savedText('cpc-crtc-type'));
/** CPC RAM expansion: 'none', '256k' or '512k'. */
export const [cpcRamExpansion, setCpcRamExpansion] = setting('cpc-ram-expansion', savedText('cpc-ram-expansion'));
/** DDI-1 disk interface on the CPC 464. */
export const [cpcDdi1, setCpcDdi1] = setting('cpc-ddi1', savedFlag('cpc-ddi1'));
/** CPC distributor name links (LK1-LK3), e.g. 'amstrad', 'schneider'. */
export const [cpcManufacturer, setCpcManufacturer] = setting('cpc-manufacturer', savedText('cpc-manufacturer'));
/** CPC 50/60 Hz link (LK4): '50' or '60'. */
export const [cpcRefresh, setCpcRefresh] = setting('cpc-refresh', savedText('cpc-refresh'));

/** Megabytes fitted to the external megabyte interface, 0-4. 0 = not fitted. */

export const [einsteinXtalDos, setEinsteinXtalDos] = setting('einstein-xtaldos', savedFlag('einstein-xtaldos'));
/** TRS-80: boot LDOS from a hidden system disk when drive :0 is empty. */
export const [trs80Ldos, setTrs80Ldos] = setting('trs80-ldos', savedFlag('trs80-ldos'));
/** Sharp MZ-80: start its tape BASIC at power-on. */
export const [mz80Basic, setMz80Basic] = setting('mz80-basic', savedFlag('mz80-basic'));
/** TRS-80 RAM from 0x4000 in K, or 'auto' for the model as shipped. */
export const [trs80Ram, setTrs80Ram] = setting('trs80-ram', savedText('trs80-ram'));
/** TRS-80: the Model I's Expansion Interface, or the Model III's disk drives. */
export const [trs80Expansion, setTrs80Expansion] = setting('trs80-expansion', savedFlag('trs80-expansion'));
/** TRS-80 Model I: the lowercase modification. */
export const [trs80Lowercase, setTrs80Lowercase] = setting('trs80-lowercase', savedFlag('trs80-lowercase'));
export const [mtxCpm, setMtxCpm] = setting('mtx-cpm', savedFlag('mtx-cpm'));
export const [mtx80Column, setMtx80Column] = setting('mtx-80-column', savedFlag('mtx-80-column'));
export const [apple2Disk2, setApple2Disk2] = setting('apple2-disk2', savedFlag('apple2-disk2'));
export const [c64Drive, setC64Drive] = setting('c64-drive', savedFlag('c64-drive'));
/** Which SID the 64 has: '6581' (the original) or '8580' (the C64C's). */
export const [c64Sid, setC64Sid] = setting('c64-sid', savedText('c64-sid'));

// ── Built-in drive count ────────────────────────────────────────────────
// How many of a machine's built-in floppy drives are fitted, kept per machine
// kind (a count chosen on the Lynx says nothing about the BBC) as one JSON
// object. A kind with no entry has every drive its model can take.

function parseDriveCounts(raw: string): Record<string, number> {
  const out: Record<string, number> = {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      for (const [kind, n] of Object.entries(parsed)) {
        if (Number.isInteger(n) && n >= 1) out[kind] = n as number;
      }
    }
  } catch { /* corrupted entry: start again with every drive fitted */ }
  return out;
}

function initialDriveCounts(): Record<string, number> {
  const counts = parseDriveCounts(savedText('drive-counts'));
  // The Apple II used to keep its count as a Hardware-pane option of its own.
  if (counts.apple2 === undefined && getSaved('apple2-drives', '') === '1') counts.apple2 = 1;
  return counts;
}

/**
 * The model of each drive, per machine kind, for machines whose drives are set
 * up one at a time (the Atari's SIO drives). The list's length is the number
 * of drives fitted. Held as JSON like the counts.
 */
function parseDriveModels(raw: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      for (const [kind, models] of Object.entries(parsed)) {
        if (Array.isArray(models) && models.length > 0 && models.every(m => typeof m === 'string')) {
          out[kind] = models as string[];
        }
      }
    }
  } catch { /* corrupted entry: back to the machine's default drives */ }
  return out;
}

function initialDriveModels(): Record<string, string[]> {
  const models = parseDriveModels(savedText('drive-models'));
  // The Atari used to have one model for every drive, set in the Hardware pane.
  const legacy = getSaved('atari-disk-drive', '');
  if (models.atari === undefined && legacy !== '') models.atari = [legacy, legacy];
  return models;
}

const _driveModels = signal(initialDriveModels());
const setDriveModelsJson = (json: string): void => { _driveModels[1](parseDriveModels(json)); };
// Registered like every other setting's signal, so Reset and the view resolve
// these two JSON tables through the same key as the rest of the catalogue.
SIGNALS.set('drive-models', {
  get: () => _driveModels[0](),
  set: (value) => setDriveModelsJson(String(value)),
});

/** The drive models saved for a machine kind, or undefined when never set up. */
export function savedDriveModels(kind: string): readonly string[] | undefined {
  return _driveModels[0]()[kind];
}

/** The drive models for a machine kind: what the user set up, else `fallback`. */
export function driveModelsFor(kind: string, fallback: readonly string[]): readonly string[] {
  return savedDriveModels(kind) ?? fallback;
}

/** Choose and persist the drives a machine kind has, one model each. */
export function setDriveModelsFor(kind: string, models: readonly string[]): void {
  const next = { ..._driveModels[0](), [kind]: [...models] };
  _driveModels[1](next);
  persistSetting('drive-models', JSON.stringify(next));
}

const _driveCounts = signal(initialDriveCounts());
const setDriveCountsJson = (json: string): void => { _driveCounts[1](parseDriveCounts(json)); };
SIGNALS.set('drive-counts', {
  get: () => _driveCounts[0](),
  set: (value) => setDriveCountsJson(String(value)),
});

/** The count saved for a machine kind, or undefined when the user never chose one. */
export function savedDriveCount(kind: string): number | undefined {
  return _driveCounts[0]()[kind];
}

/** Drives fitted for a machine kind whose model takes at most `max`, and comes
 *  with `fallback`. */
export function driveCountFor(kind: string, max: number, fallback = max): number {
  return Math.min(max, Math.max(1, savedDriveCount(kind) ?? fallback));
}

/** Choose and persist how many built-in drives a machine kind has. */
export function setDriveCountFor(kind: string, count: number): void {
  const next = { ..._driveCounts[0](), [kind]: count };
  _driveCounts[1](next);
  persistSetting('drive-counts', JSON.stringify(next));
}

export const [apple2LangCard, setApple2LangCard] = setting('apple2-langcard', savedFlag('apple2-langcard'));
export const [apple2Joystick, setApple2Joystick] = setting('apple2-joystick', savedFlag('apple2-joystick'));
export const [apple2Mockingboard, setApple2Mockingboard] = setting('apple2-mockingboard', savedFlag('apple2-mockingboard'));
export const [apple2EightyCol, setApple2EightyCol] = setting('apple2-80col', savedFlag('apple2-80col'));
export const [apple2eEightyCol, setApple2eEightyCol] = setting('apple2e-80col', savedFlag('apple2e-80col'));

export const [apple1Ram, setApple1Ram] = setting('apple1-ram', 
  savedText('apple1-ram') as '4k' | '8k' | '16k' | '32k' | '48k');

export const [vic20Ram, setVic20Ram] = setting('vic20-ram', 
  savedText('vic20-ram') as 'none' | '3k' | '8k' | '16k' | '24k' | '27k');
export const [vic20Blk5, setVic20Blk5] = setting('vic20-blk5', savedFlag('vic20-blk5'));
export const [vic20Drive, setVic20Drive] = setting('vic20-drive', savedFlag('vic20-drive'));

export const [petDrive, setPetDrive] = setting('pet-drive', savedFlag('pet-drive'));
/** A PET 2001's RAM. */
export const [petRam, setPetRam] = setting('pet-ram', savedText('pet-ram') as '4k' | '8k' | '16k' | '32k');
/** The 64K board that makes an 8032 an 8096. */
export const [pet64kBoard, setPet64kBoard] = setting('pet-64k-board', savedFlag('pet-64k-board'));

export const [c128Drive, setC128Drive] = setting('c128-drive', savedFlag('c128-drive'));
/** VDC RAM: '16k' (the 128) or '64k' (the 128D and later boards). */
export const [c128VdcRam, setC128VdcRam] = setting('c128-vdc-ram', savedText('c128-vdc-ram') as '16k' | '64k');
/** The VDC chip: 'r7a' (8563 R7A), 'r8' (8563 R8/R9, the flat 128 and the 128D) or '8568' (the 128DCR). */
export const [c128VdcChip, setC128VdcChip] = setting('c128-vdc-chip', savedText('c128-vdc-chip') as 'r7a' | 'r8' | '8568');
/** Which video chip the one canvas shows: 'auto' (the 40/80 key), '40' or '80'. */
export const [c128Display, setC128Display] = setting('c128-display', savedText('c128-display') as 'auto' | '40' | '80');
export const [plus4Drive, setPlus4Drive] = setting('plus4-drive', savedFlag('plus4-drive'));
/** The 256K RAM board fitted: 'none', 'hannes' or 'csory'. */
export const [plus4Expansion, setPlus4Expansion] =
  setting('plus4-expansion', savedText('plus4-expansion') as 'none' | 'hannes' | 'csory');
export const [apple1BasicRam, setApple1BasicRam] = setting('apple1-basic-ram', savedFlag('apple1-basic-ram'));
export const [apple1Aci, setApple1Aci] = setting('apple1-aci', savedFlag('apple1-aci'));

/** Acorn Atom fitted RAM: 2 KB standard or 12 KB fully expanded. */
export const [atomRam, setAtomRam] = setting('atom-ram', savedText('atom-ram') as '2k' | '12k' | '40k');
/** Oric Microdisc (WD1793 + boot EPROM) fitted. */
export const [oricMicrodisc, setOricMicrodisc] = setting('oric-microdisc', savedFlag('oric-microdisc'));
export const [mtx512kRam, setMtx512kRam] = setting('mtx-512k-ram', savedFlag('mtx-512k-ram'));
export const [mtxFloppy, setMtxFloppy] = setting('mtx-floppy', savedFlag('mtx-floppy'));
/** Osborne 1: start CP/M from a hidden system disk when drive A is empty. */
export const [osborneCpm, setOsborneCpm] = setting('osborne-cpm', savedFlag('osborne-cpm'));
/** Osborne 1: the double-density disk board. */
export const [osborneDoubleDensity, setOsborneDoubleDensity] = setting('osborne-double-density', savedFlag('osborne-double-density'));
export const [msxFloppy, setMsxFloppy] = setting('msx-floppy', savedFlag('msx-floppy'));
export const [sc3000Sf7000, setSc3000Sf7000] = setting('sc3000-sf7000', savedFlag('sc3000-sf7000'));
export const [bbcColorMap, setBbcColorMap] = setting('bbc-color-map', savedText('bbc-color-map') as 'pal' | 'measured');

export const [apple2Video, setApple2Video] = setting('apple2-video', 
  savedText('apple2-video') as 'mono' | 'ntsc' | 'pal');
/** Which of the Apple III's two video outputs is shown. */
export const [apple3Video, setApple3Video] = setting('apple3-video', savedText('apple3-video') as 'color' | 'grey');
/** The Apple III's RAM in KB. */
export const [apple3Ram, setApple3Ram] = setting('apple3-ram', savedText('apple3-ram') as '128' | '256' | '512');

export const [bbcDiskSystem, setBbcDiskSystem] = setting('bbc-disk-system', 
  savedText('bbc-disk-system') as 'none' | 'acorn' | '1770');
/** Sideways-RAM sockets fitted, as a decimal bit mask (bit n = socket n). */
export const [bbcSwr, setBbcSwr] = setting('bbc-swr', savedText('bbc-swr'));
/** What is on the Tube connector of a Model B or B+. */
export const [bbcSecondProcessor, setBbcSecondProcessor] = setting('bbc-second-processor',
  savedText('bbc-second-processor') as 'none' | '6502' | 'z80');
/** What a Master 128 has: one inside it (the 65C102) or on the Tube connector. */
export const [bbcMasterSecondProcessor, setBbcMasterSecondProcessor] = setting('bbc-master-second-processor',
  savedText('bbc-master-second-processor') as 'none' | '65c102' | '6502' | 'z80');
/** The Model B+'s RAM in KB: '64' or '128'. */
export const [bbcPlusRam, setBbcPlusRam] = setting('bbc-plus-ram', savedText('bbc-plus-ram') as '64' | '128');

export const [electronPlus1, setElectronPlus1] = setting('electron-plus1', savedFlag('electron-plus1'));
export const [electronPlus3, setElectronPlus3] = setting('electron-plus3', savedFlag('electron-plus3'));
export const [electronDfs, setElectronDfs] = setting('electron-dfs', savedFlag('electron-dfs'));
export const [lynxFdc, setLynxFdc] = setting('lynx-fdc', savedFlag('lynx-fdc'));
/** Amstrad PCW 50/60Hz link: on = a 60Hz machine (260-line frame, 200 lines shown). */
export const [pcw60Hz, setPcw60Hz] = setting('pcw-60hz', savedFlag('pcw-60hz'));

/** Enterprise EXDOS disk card (WD1770 + EXDOS ROM) fitted. */
export const [enterpriseExdos, setEnterpriseExdos] = setting('enterprise-exdos', savedFlag('enterprise-exdos'));
export const [colecovisionExpansion, setColecovisionExpansion] = setting('colecovision-expansion', savedText('colecovision-expansion'));
export const [colecovisionControllers, setColecovisionControllers] = setting('colecovision-controllers', savedText('colecovision-controllers'));
export const [zx8x16kRam, setZx8x16kRam] = setting('zx8x-16k-ram', savedFlag('zx8x-16k-ram'));
export const [zx81UdgRam, setZx81UdgRam] = setting('zx81-udg-ram', savedFlag('zx81-udg-ram'));
export const [zx81Udg128Ram, setZx81Udg128Ram] = setting('zx81-udg128-ram', savedFlag('zx81-udg128-ram'));
export const [zx81WrxHires, setZx81WrxHires] = setting('zx81-wrx-hires', savedFlag('zx81-wrx-hires'));
export const [zx81MemotechHrg, setZx81MemotechHrg] = setting('zx81-memotech-hrg', savedFlag('zx81-memotech-hrg'));
export const [zx81QuickSilvaHrg, setZx81QuickSilvaHrg] = setting('zx81-quicksilva-hrg', savedFlag('zx81-quicksilva-hrg'));
/** ZX81 ZX Printer on port 0xFB. */
export const [zx81ZxPrinter, setZx81ZxPrinter] = setting('zx81-zx-printer', savedFlag('zx81-zx-printer'));
/** ZX81 Chroma 81 colour interface. */
export const [zx81Chroma81, setZx81Chroma81] = setting('zx81-chroma81', savedFlag('zx81-chroma81'));
/** ZX80/ZX81 ZON X-81 AY sound interface. */
export const [zx8xZonx, setZx8xZonx] = setting('zx8x-zonx', savedFlag('zx8x-zonx'));
/** ZX80/ZX81 vertical sync (the MIC line) mixed into the sound. */
export const [zx8xVsyncSound, setZx8xVsyncSound] = setting('zx8x-vsync-sound', savedFlag('zx8x-vsync-sound'));

/** Jupiter Ace RAM pack: 'none' (stock 3K), '16k' (16K pack, 19K total) or
 *  '48k' (48K pack, 51K total). The 48K pack is the default. */
export const [aceRamPack, setAceRamPack] = setting('ace-ram-pack', savedText('ace-ram-pack') as 'none' | '16k' | '48k');
export const [vtx5000Enabled, setVtx5000Enabled] = setting('vtx5000', savedFlag('vtx5000'));
export const [specdrumEnabled, setSpecdrumEnabled] = setting('specdrum', savedFlag('specdrum'));
/** SAA1099 sound card fitted to the Spectrum (ports 0x00FF / 0x01FF). */
export const [saa1099Enabled, setSaa1099Enabled] = setting('saa1099', savedFlag('saa1099'));
/** ULAplus 64-colour palette fitted to the Spectrum (ports 0xBF3B / 0xFF3B). */
export const [ulaPlusEnabled, setUlaPlusEnabled] = setting('ulaplus', savedFlag('ulaplus'));
/** 16K/48K board issue: on = Issue 1/2 (port 0xFE bit 6 follows OUT bits 3 and 4),
 *  off = Issue 3 (bit 4 alone). */
export const [spectrumIssue2, setSpectrumIssue2] = setting('spectrum-issue2', savedFlag('spectrum-issue2'));
export const [plusDEnabled, setPlusDEnabled] = setting('plusd', savedFlag('plusd'));
export const [betaDiskEnabled, setBetaDiskEnabled] = setting('betadisk', savedFlag('betadisk'));
export const [interface1Enabled, setInterface1Enabled] = setting('interface1', savedFlag('interface1'));
export const [uspeechEnabled, setUspeechEnabled] = setting('uspeech', savedFlag('uspeech'));
export const [einsteinSpeech, setEinsteinSpeech] = setting('einstein-speech', savedFlag('einstein-speech'));

// ── Behaviour settings ──────────────────────────────────────────────────

export const [pauseOnFocusLost, setPauseOnFocusLost] = setting('pause-on-blur', savedFlag('pause-on-blur'));
/** The libraries say who provides their titles; off once that is dismissed. */
export const [libraryNotice, setLibraryNotice] = setting('library-notice', savedFlag('library-notice'));

// ── Derived ─────────────────────────────────────────────────────────────

export const needsGamepadPolling = /*@once*/ createRoot(() => createMemo(() =>
  joyMapP1() === 'gamepad' || joyMapP2() === 'gamepad'
));

// ── Persistence helpers ─────────────────────────────────────────────────

export function persistSetting(key: string, value: string | number): void {
  setSaved(key, String(value));
}

/**
 * Set and persist a boolean setting by its key, for a change that starts in a
 * machine rather than a pane (a snapshot that records a board option). Returns
 * false, changing nothing, for a key that is not a known boolean setting.
 */
export function setFlagSetting(key: string, on: boolean): boolean {
  const def = defOf(key);
  if (!def || def.kind !== 'bool') return false;
  SIGNALS.get(key)?.set(on);
  persistSetting(key, on ? 'on' : 'off');
  return true;
}

/**
 * Set and persist a string setting by its key, for a change that starts in a
 * machine rather than a pane (a program that needs other expansion RAM).
 * Returns false, changing nothing, for a key that is not a known string setting.
 */
export function setTextSetting(key: string, value: string): boolean {
  const def = defOf(key);
  if (!def || def.kind !== 'string') return false;
  SIGNALS.get(key)?.set(value);
  persistSetting(key, value);
  return true;
}

/** Set and persist every value of a monitor. */
export function applyMonitorSettings(values: MonitorSettings): void {
  batch(() => {
    for (const [key, value] of Object.entries(values)) {
      SIGNALS.get(key)?.set(value);
      persistSetting(key, value);
    }
  });
}

/** Reset every setting in a named pane group back to its default. */
export function resetSettingsGroup(pane: string): void {
  for (const [key, def] of Object.entries(SETTINGS) as [SettingKey, SettingDef][]) {
    if (def.pane !== pane) continue;
    setSaved(key, def.def);
    SIGNALS.get(key)?.set(coerce(def, def.def));
  }
}

// ── The catalogue, seen by the shell's SettingsView ───────────────────────

/** The catalogue entry for a key, or undefined if it is not a setting. */
export function defOf(key: string): SettingDef | undefined {
  return (SETTINGS as Record<string, SettingDef>)[key];
}

/** Whether a key is a setting with a readable signal. */
export function hasSignal(key: string): boolean {
  return SIGNALS.has(key);
}

/** A setting's current value, read reactively (call inside a tracking scope). */
export function settingValue(key: string): unknown {
  return SIGNALS.get(key)?.get();
}

/** A stored string as the value its `kind` describes. */
function coerce(def: SettingDef, raw: string): unknown {
  if (def.kind === 'number') return Number(raw);
  if (def.kind === 'bool') return raw === 'on';
  return raw;
}
