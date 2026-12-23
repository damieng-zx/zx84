/**
 * Which monitor is selected, and the ones people have saved for themselves.
 *
 * The settings are the truth: a monitor is selected while the settings equal
 * its own. The last one picked is remembered only to settle ties and to know
 * which saved monitor an adjustment started from.
 */

import { createRoot, createSignal } from 'solid-js';
import { getSaved, setSaved } from '@/store/persistence.ts';
import {
  applyMonitorSettings, monitorChoice, persistSetting, setMonitorChoice, settingValue,
} from '@/store/settings.ts';
import { CUSTOM_PRESET, matches, MONITOR_PRESETS, PRESET_KEYS } from '@/display/monitor-presets.ts';
import {
  cleanMonitors, cleanSettings, FULL_KEYS, mergeMonitors, NEUTRAL_PICTURE, type FullMonitorSettings, type SavedMonitor,
} from '@/display/monitor-file.ts';

const KEY = 'my-monitors';
/** Tells a saved monitor's id from a built-in one's. */
const MINE = 'my:';

function read(): SavedMonitor[] {
  try { return mergeMonitors([], cleanMonitors(JSON.parse(getSaved(KEY, '[]')))).monitors; } catch { return []; }
}

const [myMonitors, setMyMonitors] = createRoot(() => createSignal<readonly SavedMonitor[]>(read()));
export { myMonitors };

export const myMonitorId = (name: string): string => MINE + name;

/** Change the saved list. Starts from what is stored, which another tab may
 *  have added to. False if the browser would not keep it. */
function update(change: (list: SavedMonitor[]) => SavedMonitor[]): boolean {
  const next = change(read()).sort((a, b) => a.name.localeCompare(b.name));
  const json = JSON.stringify(next);
  setSaved(KEY, json);
  if (getSaved(KEY, '') !== json) return false;
  setMyMonitors(next);
  return true;
}

function choose(id: string): void {
  setMonitorChoice(id);
  persistSetting('monitor-choice', id);
}

/** The monitor the current settings amount to; 'custom' for none. */
export function currentMonitor(): string {
  const ids = [
    ...myMonitors().filter(m => matches(m.settings, settingValue, FULL_KEYS)).map(m => myMonitorId(m.name)),
    ...MONITOR_PRESETS.filter(p => matches(p.settings, settingValue, PRESET_KEYS)).map(p => p.id),
  ];
  return ids.find(id => id === monitorChoice()) ?? ids[0] ?? CUSTOM_PRESET;
}

/** The saved monitor last picked, adjusted since or not; null if a built-in. */
export function pickedMonitor(): SavedMonitor | null {
  return myMonitors().find(m => myMonitorId(m.name) === monitorChoice()) ?? null;
}

/** Switch to a monitor by id. */
export function selectMonitor(id: string): void {
  const mine = myMonitors().find(m => myMonitorId(m.name) === id);
  const preset = MONITOR_PRESETS.find(p => p.id === id);
  if (mine) applyMonitorSettings(mine.settings);
  // A built-in leaves the picture controls to the user, but not where a saved
  // monitor was what set them.
  else if (preset) applyMonitorSettings(pickedMonitor() ? { ...preset.settings, ...NEUTRAL_PICTURE } : preset.settings);
  else return;
  choose(id);
}

/** Every Monitor setting as it stands. */
export function currentSettings(): FullMonitorSettings {
  return cleanSettings(Object.fromEntries(FULL_KEYS.map(k => [k, settingValue(k)])));
}

/** Save the current settings under a name, replacing any monitor that has it. */
export function saveMonitor(name: string): boolean {
  const settings = currentSettings();
  if (!update(list => [...list.filter(m => m.name !== name), { name, settings }])) return false;
  choose(myMonitorId(name));
  return true;
}

/** Forget a saved monitor. The picture stays as it is. */
export function deleteMonitor(name: string): boolean {
  if (!update(list => list.filter(m => m.name !== name))) return false;
  if (monitorChoice() === myMonitorId(name)) choose('');
  return true;
}

/** Add monitors from a file. Returns the names they were given, leaving out
 *  any already here, or null if the browser would not keep them. */
export function addMonitors(incoming: readonly SavedMonitor[]): string[] | null {
  let names: string[] = [];
  const kept = update(list => {
    const merged = mergeMonitors(list, incoming);
    names = merged.names;
    return merged.monitors;
  });
  return kept ? names : null;
}
