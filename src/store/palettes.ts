/**
 * Palettes people have loaded from files, and which one each kind of
 * machine shows. They are kept apart from the machine's own colour map, which
 * stands for whenever no loaded palette is picked.
 */

import { createRoot, createSignal } from 'solid-js';
import { getSaved, setSaved } from '@/store/persistence.ts';
import { cleanName } from '@/display/monitor-file.ts';

export interface SavedPalette {
  /** What it is called, which is also what tells it from the others. */
  readonly name: string;
  /** 0xRRGGBB, in the order the file had them. */
  readonly colors: readonly number[];
}

const LIST_KEY = 'my-palettes';
const PICKED_KEY = 'my-palette-picked';

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function readJson(key: string): unknown {
  try { return JSON.parse(getSaved(key, 'null')); } catch { return null; }
}

function readList(): SavedPalette[] {
  const raw = readJson(LIST_KEY);
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((p: unknown) => {
    if (!isObject(p) || !Array.isArray(p.colors) || p.colors.length < 2 || p.colors.length > 256) return [];
    const name = cleanName(p.name);
    const valid = p.colors.every(c => Number.isInteger(c) && c >= 0 && c <= 0xFFFFFF);
    return name && valid ? [{ name, colors: p.colors as number[] }] : [];
  });
}

function readPicked(): Record<string, string> {
  const raw = readJson(PICKED_KEY);
  return isObject(raw) ? Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === 'string')) as Record<string, string> : {};
}

const [myPalettes, setMyPalettes] = createRoot(() => createSignal<readonly SavedPalette[]>(readList()));
const [picked, setPicked] = createRoot(() => createSignal<Readonly<Record<string, string>>>(readPicked()));
export { myPalettes };

/** Change the saved list. Starts from what is stored, which another tab may
 *  have added to. False if the browser would not keep it. */
function update(change: (list: SavedPalette[]) => SavedPalette[]): boolean {
  const next = change(readList()).sort((a, b) => a.name.localeCompare(b.name));
  const json = JSON.stringify(next);
  setSaved(LIST_KEY, json);
  if (getSaved(LIST_KEY, '') !== json) return false;
  setMyPalettes(next);
  return true;
}

function storePicked(next: Record<string, string>): void {
  setPicked(next);
  setSaved(PICKED_KEY, JSON.stringify(next));
}

/** The loaded palette a kind of machine shows, or null for its own colours. */
export function pickedPalette(kind: string): SavedPalette | null {
  const name = Object.prototype.hasOwnProperty.call(picked(), kind) ? picked()[kind] : null;
  return myPalettes().find(p => p.name === name) ?? null;
}

/** Show a loaded palette on a kind of machine, or with null its own colours. */
export function pickPalette(kind: string, name: string | null): void {
  const next = { ...picked() };
  delete next[kind];
  if (name !== null) next[kind] = name;
  storePicked(next);
}

/** Put every machine back to its own colours. The palettes are kept. */
export const clearPickedPalettes = (): void => storePicked({});

/** Keep palettes, each replacing any that has its name. */
export function addPalettes(incoming: readonly SavedPalette[]): boolean {
  return update(list => [...list.filter(p => !incoming.some(i => i.name === p.name)), ...incoming]);
}

/** Forget a loaded palette. Machines showing it go back to their own colours. */
export function deletePalette(name: string): boolean {
  if (!update(list => list.filter(p => p.name !== name))) return false;
  storePicked(Object.fromEntries(Object.entries(picked()).filter(([, v]) => v !== name)));
  return true;
}

/** A name for the palette in a file: the file's own, without the ending. */
export const paletteName = (filename: string): string => cleanName(filename.replace(/\.[^.]*$/, '')) || 'Palette';
