/**
 * The Videopac's keyboard: 49 keys printed on one flat black sheet, the same on
 * the G7000 and the Odyssey².
 *
 * Measured from a photograph taken from straight above (Wikimedia Commons,
 * "Videopac g7000-keyboard1152px"), at 50 units to the pitch of the top two
 * rows. The letter keys are a little further apart. The photograph leans by a
 * degree or so and SPACE is 2 units off centre in it; here rows are level and
 * the sheet is the same on both sides.
 */

import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';

export type VideopacKeyStyle = 'plain' | 'red' | 'reset';

export interface VideopacKey {
  readonly id: string;
  /** The character `keyboard.ts` knows the key by; '' for RESET, which is not in
   *  the matrix. */
  readonly char: string;
  readonly legend: string;
  readonly label: string;
  readonly style: VideopacKeyStyle;
}

export interface PlacedVideopacKey {
  readonly key: VideopacKey;
  readonly box: SceneBox;
}

/** The sheet, and the case around it. */
export const SHEET: SceneBox = { x: 20, y: 9, width: 538, height: 369 };
export const VIDEOPAC_SCENE = { width: SHEET.width + 2 * SHEET.x, height: SHEET.height + 2 * SHEET.y + 4 } as const;
const CENTRE = VIDEOPAC_SCENE.width / 2;

const KEY_W = 41;
const KEY_H = 22.6;
const PITCH = 50;
const LETTER_PITCH = 50.7;

/** Middle of each row, down from the top of the sheet. */
const ROW_Y = { numbers: 41, functions: 96.6, q: 174.7, a: 222.6, z: 270.6, space: 323.3 } as const;

/** A white line round a group of keys, broken along the top by its names. */
export interface GroupFrame {
  readonly box: SceneBox;
  readonly names: readonly { readonly text: string; readonly x: number; readonly red?: boolean }[];
}

const onSheet = (y: number): number => SHEET.y + y;
const column = (i: number): number => CENTRE + (i - 4.5) * PITCH;

export const FRAMES: readonly GroupFrame[] = [
  { box: { x: CENTRE - 255.5, y: onSheet(13.7), width: 511, height: 46.6 }, names: [{ text: 'NUMERIC', x: CENTRE }] },
  {
    box: { x: CENTRE - 255.5, y: onSheet(71.2), width: 511, height: 48.6 },
    names: [
      { text: 'FUNCTION', x: column(2), red: true },
      { text: 'INPUT', x: column(6.5), red: true },
      { text: 'RESET', x: column(9), red: true },
    ],
  },
  { box: { x: CENTRE - 260, y: onSheet(150), width: 520, height: 205.5 }, names: [{ text: 'ALPHA', x: CENTRE }] },
];

/** The bars either side of SPACE: fine, and thicker next to the key. `x` is
 *  from the key outwards. */
export const BARS_Y: readonly [top: number, height: number] = [onSheet(310.5), 24];
export const BARS_WIDTH = 183;
export function spaceBars(): readonly { readonly x: number; readonly width: number }[] {
  const bars: { x: number; width: number }[] = [];
  let x = 0;
  for (let i = 0; x < BARS_WIDTH; i++) {
    const width = Math.max(1.1, 3.6 - i * 0.45);
    bars.push({ x, width });
    x += width + 1.35;
  }
  return bars;
}

const key = (char: string, legend = char, label = legend, style: VideopacKeyStyle = 'plain', id = char): VideopacKey =>
  ({ id, char, legend, label, style });

function row(keys: readonly VideopacKey[], first: number, pitch: number, middle: number): PlacedVideopacKey[] {
  return keys.map((k, i) => ({
    key: k,
    box: { x: first + i * pitch - KEY_W / 2, y: onSheet(middle) - KEY_H / 2, width: KEY_W, height: KEY_H },
  }));
}

export function placeVideopacKeys(): readonly PlacedVideopacKey[] {
  const letters = (text: string, keysIn: number, middle: number): PlacedVideopacKey[] =>
    row([...text].map(ch => key(ch, ch, ch === '.' ? 'full stop' : ch === '?' ? 'question mark' : ch)),
      CENTRE - 4.5 * LETTER_PITCH + keysIn * LETTER_PITCH, LETTER_PITCH, middle);
  return [
    ...row([...'0123456789'].map(ch => key(ch)), column(0), PITCH, ROW_Y.numbers),
    ...row([
      key('+', '+', 'plus', 'red'), key('-', '−', 'minus', 'red'), key('*', '×', 'times', 'red'),
      key('/', '÷', 'divide', 'red'), key('=', '=', 'equals', 'red'),
      key('Y', 'YES', 'YES, also Y', 'red', 'yes'), key('N', 'NO', 'NO, also N', 'red', 'no'),
      key('\b', 'CLEAR', 'CLEAR', 'red'), key('\r', 'ENTER', 'ENTER', 'red'),
      key('', '', 'RESET', 'reset', 'reset'),
    ], column(0), PITCH, ROW_Y.functions),
    ...letters('QWERTYUIOP', 0, ROW_Y.q),
    ...letters('ASDFGHJKL', 0.46, ROW_Y.a),
    ...letters('ZXCVBNM.?', 0.95, ROW_Y.z),
    {
      key: key(' ', 'SPACE', 'SPACE', 'red'),
      box: { x: CENTRE - 71, y: onSheet(ROW_Y.space) - 10.3, width: 142, height: 20.6 },
    },
  ];
}
