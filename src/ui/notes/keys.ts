/** Where the keys of a piano keyboard go across a given width, in whole pixels. */

import { isBlackKey } from '@/ui/notes/pitch.ts';

/** The 88 keys of a piano, A0 to C8. */
export const LOWEST_KEY = 21;
export const HIGHEST_KEY = 108;

const BLACK_WIDTH = 0.6;

export interface Key {
  readonly note: number;
  readonly black: boolean;
  readonly x: number;
  readonly width: number;
}

export interface KeyLayout {
  /** In note order from LOWEST_KEY. */
  readonly keys: readonly Key[];
  /** Width of a note in the roll: a black key's. */
  readonly noteWidth: number;
}

export function layoutKeys(width: number): KeyLayout {
  const whites = Array.from({ length: HIGHEST_KEY - LOWEST_KEY + 1 }, (_, i) => LOWEST_KEY + i)
    .filter(n => !isBlackKey(n)).length;
  const edge = (i: number) => Math.round((i * width) / whites);
  const noteWidth = Math.max(1, Math.round((width / whites) * BLACK_WIDTH));
  const keys: Key[] = [];
  let white = 0;
  for (let note = LOWEST_KEY; note <= HIGHEST_KEY; note++) {
    if (isBlackKey(note)) {
      keys.push({ note, black: true, x: edge(white) - Math.floor(noteWidth / 2), width: noteWidth });
    } else {
      keys.push({ note, black: false, x: edge(white), width: edge(white + 1) - edge(white) });
      white++;
    }
  }
  return { keys, noteWidth };
}

/** The middle of a note between the keys as well as on them, so that a slide or
 *  vibrato shows as one; null off either end of the keyboard. */
export function noteCentre(layout: KeyLayout, note: number): number | null {
  const at = note - LOWEST_KEY;
  if (at < -0.5 || at > layout.keys.length - 0.5) return null;
  const below = Math.min(layout.keys.length - 1, Math.max(0, Math.floor(at)));
  const above = Math.min(layout.keys.length - 1, below + 1);
  const centre = (i: number) => layout.keys[i].x + layout.keys[i].width / 2;
  const share = Math.min(1, Math.max(0, at - below));
  return centre(below) + (centre(above) - centre(below)) * share;
}
