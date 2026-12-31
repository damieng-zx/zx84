/** What the MO5's and the TO7/70's tests share. */

/** Row, column, and the key's unshifted character or our name for it. */
export const KEYS: readonly (readonly [number, number, string])[] = [
  [1, 0, 'w'], [1, 2, 'c'],
  [2, 0, 'x'], [2, 2, 'v'], [2, 3, 'q'], [2, 4, '*'], [2, 5, 'a'], [2, 6, '+'], [2, 7, '1'],
  [3, 0, ' '], [3, 2, 'b'], [3, 3, 's'], [3, 4, '/'], [3, 5, 'z'], [3, 6, '-'], [3, 7, '2'],
  [4, 0, '@'], [4, 2, 'm'], [4, 3, 'd'], [4, 4, 'p'], [4, 5, 'e'], [4, 6, '0'], [4, 7, '3'],
  [5, 0, '.'], [5, 2, 'l'], [5, 3, 'f'], [5, 4, 'o'], [5, 5, 'r'], [5, 6, '9'], [5, 7, '4'],
  [6, 0, ','], [6, 2, 'k'], [6, 3, 'g'], [6, 4, 'i'], [6, 5, 't'], [6, 6, '8'], [6, 7, '5'],
  [7, 0, 'n'], [7, 2, 'j'], [7, 3, 'h'], [7, 4, 'u'], [7, 5, 'y'], [7, 6, '7'], [7, 7, '6'],
];
export const NAMED: readonly (readonly [number, number, string])[] = [
  [1, 1, 'ArrowUp'], [1, 3, 'End'], [1, 4, 'Enter'], [1, 5, 'ControlLeft'],
  [1, 6, 'Tab'], [1, 7, 'Escape'], [2, 1, 'ArrowLeft'], [3, 1, 'ArrowDown'], [4, 1, 'ArrowRight'],
  [5, 1, 'Home'], [6, 1, 'Insert'], [7, 1, 'Delete'],
];
/** The BASIC key, which the TO7/70 does not have. */
export const MO5_ONLY: readonly (readonly [number, number, string])[] = [[0, 1, 'AltLeft']];

/**
 * The rows of the 40 by 25 text screen that have anything on them. `font` is the
 * ROM's characters, eight bytes each from the space on, bottom row first. The
 * underline is left out: it is the blinking cursor.
 */
export function screenText(shapes: Uint8Array, font: Uint8Array): string[] {
  const glyphs = new Map<string, string>();
  for (let c = 0x7E; c >= 0x20; c--) {
    if (c === 0x5F) continue;
    const from = (c - 0x20) * 8;
    glyphs.set(font.slice(from, from + 8).reverse().join(), String.fromCharCode(c));
  }
  const rows: string[] = [];
  for (let row = 0; row < 25; row++) {
    let text = '';
    for (let col = 0; col < 40; col++) {
      const cell = Array.from({ length: 8 }, (_, y) => shapes[(row * 8 + y) * 40 + col]);
      text += glyphs.get(cell.join()) ?? ' ';
    }
    if (text.trim()) rows.push(text.trimEnd());
  }
  return rows;
}

/** Whether two files are the same: `toEqual` takes seconds over a whole disk. */
export const sameBytes = (a: Uint8Array | null, b: Uint8Array): boolean => a !== null && Buffer.compare(a, b) === 0;
