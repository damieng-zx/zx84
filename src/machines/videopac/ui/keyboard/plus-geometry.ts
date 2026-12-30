/**
 * The G7400's keyboard: 61 printed keys in six rows, on one flat black sheet.
 *
 * Measured from two photographs on Wikimedia Commons, "Festival du jeu video
 * 20080926 022" (a French console, in fine detail) and "Philips Videopac G7400"
 * (an English one, for its legends). The perspective is taken out with the row
 * widths, and with the ring on the French shift lock, which is a circle. At 50
 * units to the pitch, every row falls on the same ten columns or half-way between
 * them, and the twelve small keys along the top span the same width.
 */

import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';
import type { LatchMode } from '@/ui/keyboard/latch-keyboard.ts';

export interface PlusKey {
  readonly id: string;
  /** The name `keyboard.ts` knows the key by; '' for RESET, which is not in the
   *  matrix. */
  readonly char: string;
  readonly label: string;
  /** One large character, or a word with its printed width. */
  readonly legend: string;
  readonly word?: number;
  /** What SHIFT gives: over a key of the lower rows, or on a small one. */
  readonly shifted?: string;
  readonly latch?: LatchMode;
}

export interface PlacedPlusKey {
  readonly key: PlusKey;
  readonly box: SceneBox;
  readonly small: boolean;
}

const PITCH = 50;
const COLUMN_0 = 77;
export const PLUS_SHEET: SceneBox = { x: 20, y: 9, width: 9 * PITCH + 2 * (COLUMN_0 - 20), height: 222 };
export const PLUS_SCENE = { width: PLUS_SHEET.width + 2 * PLUS_SHEET.x, height: PLUS_SHEET.height + 2 * PLUS_SHEET.y } as const;

const KEY = { width: 38, height: 20.4 } as const;
const SMALL = { width: 35.8, height: 20.4 } as const;
const SPACE_WIDTH = 50.5;
/** Middle of each row, down from the top of the sheet. */
const ROWS = [15, 51.6, 87.2, 125.9, 162.3, 199.1] as const;
/** How far over the middle of its key a shifted legend is. */
export const SHIFTED_RISE = 18.2;

function place(row: number, column: number, key: PlusKey, small = false, width: number = small ? SMALL.width : KEY.width): PlacedPlusKey {
  const { height } = small ? SMALL : KEY;
  return {
    key, small,
    box: { x: COLUMN_0 + column * PITCH - width / 2, y: PLUS_SHEET.y + ROWS[row] - height / 2, width, height },
  };
}

const symbol = (char: string, shifted: string, label: string): PlusKey => ({ id: char, char, label, legend: char, shifted });
const word = (char: string, legend: string, width: number, label = legend, latch?: LatchMode): PlusKey =>
  ({ id: legend, char, label, legend, word: width, latch });
const plain = (char: string, legend = char, label = legend, shifted?: string): PlusKey =>
  ({ id: char, char, label, legend, shifted });

const TOP: readonly PlusKey[] = [
  word('Shift', 'SHIFT', 24, 'SHIFT', 'oneshot'), word('CapsLock', 'LOCK', 23.5), word('Control', 'CNTL', 21.6, 'CNTL', 'oneshot'),
  symbol(':', '*', 'colon, asterisk'), symbol('|', '@', 'bar, at'), symbol(']', '[', 'square brackets'),
  symbol('¨', '^', 'diaeresis, circumflex'), symbol(',', '/', 'comma, slash'), symbol('<', '>', 'less than, greater than'),
  word('Escape', 'ESC', 17), word('Pause', 'BREAK', 28), word('Return', 'RET', 16),
];
const FUNCTIONS: readonly PlusKey[] = [
  plain('+', '+', 'plus', '↑'), plain('-', '−', 'minus', '↓'), plain('*', '×', 'times', '↖'),
  plain('/', '÷', 'divide', '←'), plain('=', '=', 'equals', '→'),
  { ...word('Y', 'YES', 17, 'YES, also Y') }, { ...word('N', 'NO', 13, 'NO, also N') },
  { ...word('\b', 'CLEAR', 28.5), shifted: ';' }, { ...word('\r', 'ENTER', 28.5), shifted: '—' },
  word('', 'RESET', 27),
];

export function placePlusKeys(): readonly PlacedPlusKey[] {
  const letters = (row: number, from: number, text: string): PlacedPlusKey[] => [...text].map((ch, i) =>
    place(row, from + i, plain(ch, ch === '.' ? '·' : ch, ch === '.' ? 'full stop' : ch === '?' ? 'question mark' : ch)));
  return [
    ...TOP.map((key, i) => place(0, (i * 9) / 11, key, true)),
    ...[...'0123456789'].map((ch, i) => place(1, i, plain(ch, ch, ch, '#!"£$%&\'()'[i]))),
    ...FUNCTIONS.map((key, i) => place(2, i, key)),
    ...letters(3, 0, 'QWERTYUIOP'),
    ...letters(4, 0.5, 'ASDFGHJKL'),
    place(5, 0, word(' ', 'SPACE', 28.5), false, SPACE_WIDTH),
    ...letters(5, 1, 'ZXCVBNM.?'),
  ];
}
