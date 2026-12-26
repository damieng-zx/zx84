/**
 * Monitors people have made themselves, and the JSON file they are shared as.
 *
 * Unlike the built-in presets these hold the picture controls too: they are
 * someone's whole set-up, not a model of set. Files come from other people, so
 * nothing in one is taken on trust: every value is brought into the range its
 * control has, a missing one gets its default, and anything unknown is dropped.
 */

import {
  FLAT, legacyAttributeMask, matches, MONITOR_RANGES, type MonitorSettings, type NumericMonitorKey, type PictureKey,
} from '@/display/monitor-presets.ts';
import { parseSignal } from '@/display/look.ts';
import { parsePanel } from '@/display/lcd.ts';
import { parsePhosphor } from '@/display/phosphor.ts';

export type FullMonitorSettings = MonitorSettings & { readonly [K in PictureKey]: number };

export interface SavedMonitor {
  /** What it is called, which is also what tells it from the others. */
  readonly name: string;
  readonly settings: FullMonitorSettings;
}

/** The picture controls as the machine sent the picture. */
export const NEUTRAL_PICTURE: { readonly [K in PictureKey]: number } = {
  'brightness': 0, 'contrast': 50, 'saturation': 50, 'gamma': 0, 'attr-grid': 0,
};

const DEFAULTS: FullMonitorSettings = { ...FLAT, ...NEUTRAL_PICTURE };
export const FULL_KEYS = Object.keys(DEFAULTS) as (keyof FullMonitorSettings)[];

export const MAX_NAME = 40;

/** A name fit to show in a menu, or '' if there is nothing left of it. */
export function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // Control characters, and the marks that reorder text around them.
  const printable = raw.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
  return [...printable].slice(0, MAX_NAME).join('').trim();
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Settings from anywhere, every one of them made valid. */
export function cleanSettings(raw: Record<string, unknown>): FullMonitorSettings {
  const legacy = legacyAttributeMask(raw['mask-type'], raw['mask-strength']);
  if (legacy) raw = { ...raw, ...legacy };
  const own = (key: string) => (Object.prototype.hasOwnProperty.call(raw, key) ? raw[key] : undefined);
  const out: Record<string, unknown> = {
    'phosphor': parsePhosphor(String(own('phosphor') ?? DEFAULTS.phosphor)),
    'signal': parseSignal(String(own('signal') ?? DEFAULTS.signal)),
    'panel': parsePanel(String(own('panel') ?? DEFAULTS.panel)),
  };
  for (const key of Object.keys(MONITOR_RANGES) as NumericMonitorKey[]) {
    const v = own(key);
    const [min, max] = MONITOR_RANGES[key];
    out[key] = typeof v === 'number' && Number.isFinite(v)
      ? Math.max(min, Math.min(max, Math.round(v))) : DEFAULTS[key];
  }
  return out as unknown as FullMonitorSettings;
}

/** The usable monitors in a list from storage or a file; the first of any name. */
export function cleanMonitors(raw: unknown): SavedMonitor[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedMonitor[] = [];
  for (const m of raw) {
    if (!isObject(m) || !isObject(m.settings)) continue;
    const name = cleanName(m.name);
    if (name) out.push({ name, settings: cleanSettings(m.settings) });
  }
  return out;
}

export const sameSettings = (a: FullMonitorSettings, b: FullMonitorSettings): boolean =>
  matches(a, k => b[k as keyof FullMonitorSettings], FULL_KEYS);

/**
 * `existing` with `incoming` added. One already there under the same name is
 * left alone if it is identical, and otherwise both are kept, the newcomer
 * numbered. `names` are the monitors as added, in order.
 */
export function mergeMonitors(
  existing: readonly SavedMonitor[], incoming: readonly SavedMonitor[],
): { monitors: SavedMonitor[]; names: string[] } {
  const monitors = [...existing];
  const names: string[] = [];
  for (const m of incoming) {
    if (monitors.some(e => e.name === m.name && sameSettings(e.settings, m.settings))) continue;
    let name = m.name;
    for (let n = 2; monitors.some(e => e.name === name); n++) {
      const suffix = ` (${n})`;
      name = [...m.name].slice(0, MAX_NAME - suffix.length).join('').trim() + suffix;
    }
    monitors.push({ name, settings: m.settings });
    names.push(name);
  }
  return { monitors, names };
}

// ── The file ────────────────────────────────────────────────────────────

const FORMAT = 'zx84-monitors';
const VERSION = 1;
/** Far more than any real file; a guard against being handed the wrong one. */
const MAX_BYTES = 1_000_000;

export function encodeMonitorFile(monitors: readonly SavedMonitor[]): Uint8Array {
  const json = JSON.stringify({ format: FORMAT, version: VERSION, monitors }, null, 2);
  return new TextEncoder().encode(json + '\n');
}

/** Read a monitor file, or throw an Error that says what is wrong with it. */
export function decodeMonitorFile(data: Uint8Array): SavedMonitor[] {
  let file: unknown;
  if (data.length <= MAX_BYTES) {
    try { file = JSON.parse(new TextDecoder().decode(data)); } catch { /* reported below */ }
  }
  if (!isObject(file) || file.format !== FORMAT) throw new Error('not a ZX84 monitor file');
  if (typeof file.version !== 'number' || file.version > VERSION) {
    throw new Error('made by a newer version of ZX84');
  }
  const monitors = cleanMonitors(file.monitors);
  if (!monitors.length) throw new Error('no monitors in the file');
  return monitors;
}

/** A download name for one monitor, or for a set of them. */
export function monitorFilename(monitors: readonly SavedMonitor[]): string {
  const stem = monitors.length === 1
    ? monitors[0].name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').toLowerCase() : '';
  return `${stem || (monitors.length === 1 ? 'monitor' : 'my-monitors')}.zx84-monitor.json`;
}
