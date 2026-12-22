/**
 * Where the caps of the Commodore 16 and the Plus/4 are and what they say, read
 * off photographs of both. They press the same matrix (`PLUS4_MATRIX`) and are
 * otherwise two different keyboards.
 *
 * The 16 has the 64's case and so its key positions, with other keys in them: ESC
 * for the left arrow, four cursor keys on the digit row, a wide CLEAR/HOME where
 * RESTORE is, and £ and = by the right SHIFT.
 *
 * The Plus/4's rows all start flush at the left. It has a CONTROL key at both ends
 * of the Q row, its function keys are four flat bars above the digits, and its
 * cursor keys are four arrow-shaped caps in a diamond at the lower right.
 */

import { clipPath, type Point } from '@/ui/components/cap-shape.ts';
import {
  CBM_PITCH as U, cbmDeck, type CbmCap, type CbmFace, type CbmKeyDef,
} from '@/machines/shared/ui/cbm-keyboard/layout.ts';

const PAD = 16;

/** The digits; CTRL and C= with one give the two colours on its front. */
const DIGITS: readonly CbmCap[] = [
  ['1', '1', '!', 'BLK\nORNG'], ['2', '2', '"', 'WHT\nBRN'], ['3', '3', '#', 'RED\nYL GRN'],
  ['4', '4', '$', 'CYN\nPINK'], ['5', '5', '%', 'PUR\nBL GRN'], ['6', '6', '&', 'GRN\nL BLU'],
  ['7', '7', '\'', 'BLU\nD BLU'], ['8', '8', '(', 'YEL\nL GRN'], ['9', '9', ')', 'RVS\nON'],
  ['0', 'Ø', '↑', 'RVS\nOFF'],
];
const letters = (row: string): CbmCap[] => [...row].map((c) => [c.toLowerCase(), c] as const);
const BOTTOM: readonly CbmCap[] = [
  ...letters('ZXCVBNM'),
  [',', ',', '<', 'FLASH\nON'], ['.', '.', '>', 'FLASH\nOFF'], ['/', '/', '?'],
];

function c16Keys(): CbmKeyDef[] {
  // The leftmost caps (RUN/STOP, C=) start a quarter key in, the others half a key.
  const { keys, put, run } = cbmDeck(PAD - 0.25 * U, PAD, 'fronted');

  let x = put(0.5, 0, 1, 'esc', 'ESC', { name: 'arrow-left', word: true });
  x = run(x, 0, DIGITS);
  x = put(x, 0, 1, 'left', '←', { name: 'crsr-lr' });
  x = put(x, 0, 1, 'right', '→');
  x = put(x, 0, 1, 'up', '↑', { name: 'arrow-up' });
  x = put(x, 0, 1, 'down', '↓', { name: 'crsr-ud' });
  put(x, 0, 1, 'del', 'DEL', { shift: 'INST', word: true });

  x = put(0.5, 1, 1.5, 'ctrl', 'CTRL', { action: 'modifier', word: true });
  x = run(x, 1, [...letters('QWERTYUIOP'), ['@', '@'], ['+', '+'], ['-', '−']]);
  put(x, 1, 1.5, 'home', 'HOME', { shift: 'CLEAR', word: true });

  x = put(0.25, 2, 1, 'stop', 'STOP', { shift: 'RUN', word: true });
  x = put(x, 2, 1, 'shift-lock', 'LOCK', { shift: 'SHIFT', action: 'shift-lock', word: true });
  x = run(x, 2, [...letters('ASDFGHJKL'), [':', ':', '['], [';', ';', ']'], ['*', '*']]);
  put(x, 2, 2, 'return', 'RETURN', { word: true });

  x = put(0.25, 3, 1, 'cbm', 'C=', { action: 'modifier', word: true });
  x = put(x, 3, 1.5, 'lshift', 'SHIFT', { action: 'modifier', word: true });
  x = run(x, 3, BOTTOM);
  x = put(x, 3, 1.5, 'rshift', 'SHIFT', { name: 'lshift', action: 'modifier', word: true });
  run(x, 3, [['pound', '£'], ['=', '=', undefined, 'π ←']]);

  put(3, 4, 9, 'space', '', { word: true, cap: 'tall' });

  ([['f1', 'f 1', 'f 4'], ['f2', 'f 2', 'f 5'], ['f3', 'f 3', 'f 6'], ['help', 'HELP', 'f 7']] as const)
    .forEach(([id, main, front], row) => put(17.5, row, 1.5, id, main, { front, word: true }));
  return keys;
}

/** An upward arrow with cut-off wings, tip at the top, about its base's centre. */
const ARROW: readonly Point[] = [
  [0, -26], [16, -10], [10, -4], [4, -10], [4, 0], [-4, 0], [-4, -10], [-10, -4], [-16, -10],
];
/** From the middle of the diamond to the foot of each arrow. */
const ARROW_FOOT = 8;

/** A cursor cap: the arrow turned `turns` quarter-turns clockwise about (cx, cy). */
function arrowCap(cx: number, cy: number, id: string, name: string, main: string, turns: number): CbmKeyDef {
  let points = ARROW.map(([x, y]): Point => [x, y - ARROW_FOOT]);
  for (let i = 0; i < turns; i++) points = points.map(([x, y]): Point => [-y, x]);
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const box = {
    x: cx + left, y: cy + top, width: Math.max(...xs) - left, height: Math.max(...ys) - top,
  };
  const clip = clipPath(points.map(([x, y]): Point => [x - left, y - top]), box);
  return { id, name, main, action: 'key', grey: true, cap: 'low', clip, box };
}

const BAR_TOP = 10;
const BAR_HEIGHT = 16;
/** Where the Plus/4's digit row starts, under the function bars. */
const PLUS4_TOP = 40;

function plus4Keys(): CbmKeyDef[] {
  const { keys, put, run } = cbmDeck(PAD, PLUS4_TOP, 'fronted');
  const proper = (caps: readonly CbmCap[]): CbmCap[] => caps.map(([id, main, shift, front]) => [
    id, main, shift, front?.toLowerCase().replace(/(^|[ \n])[a-z]/g, (c) => c.toUpperCase()),
  ]);

  let x = put(0, 0, 1, 'esc', 'Esc', { name: 'arrow-left', word: true });
  x = run(x, 0, [...proper(DIGITS), ['+', '+'], ['-', '−'], ['=', '=', undefined, 'π ←']]);
  x = put(x, 0, 1, 'home', 'Home', { shift: 'Clear', word: true });
  put(x, 0, 1, 'del', 'Del', { shift: 'Inst', word: true });

  x = put(0, 1, 1.5, 'ctrl', 'Control', { action: 'modifier', word: true });
  x = run(x, 1, [...letters('QWERTYUIOP'), ['@', '@'], ['pound', '£'], ['*', '*']]);
  put(x, 1, 1.5, 'rctrl', 'Control', { name: 'ctrl', action: 'modifier', word: true });

  x = put(0, 2, 1, 'stop', 'Stop', { shift: 'Run', word: true });
  x = put(x, 2, 1, 'shift-lock', 'Lock', { shift: 'Shift', action: 'shift-lock', word: true });
  x = run(x, 2, [...letters('ASDFGHJKL'), [':', ':', '['], [';', ';', ']']]);
  put(x, 2, 2, 'return', 'Return', { word: true });

  x = put(0, 3, 1, 'cbm', 'C=', { action: 'modifier', word: true });
  x = put(x, 3, 1.5, 'lshift', 'Shift', { action: 'modifier', word: true });
  x = run(x, 3, proper(BOTTOM));
  put(x, 3, 1.5, 'rshift', 'Shift', { name: 'lshift', action: 'modifier', word: true });

  put(3.5, 4, 9, 'space', '', { word: true, cap: 'tall' });

  const bars = ([['f1', 'F1/F4'], ['f2', 'F2/F5'], ['f3', 'F3/F6'], ['help', 'HELP/F7']] as const)
    .map(([id, main], i): CbmKeyDef => ({
      id, name: id, main, action: 'key', grey: true, word: true, cap: 'low',
      box: { x: PAD + (1 + 2 * i) * U, y: BAR_TOP, width: 1.7 * U, height: BAR_HEIGHT },
    }));

  const cx = PAD + 15.15 * U;
  const cy = PLUS4_TOP + 3.97 * U;
  return [
    ...keys, ...bars,
    arrowCap(cx, cy, 'up', 'arrow-up', '↑', 0),
    arrowCap(cx, cy, 'right', 'right', '→', 1),
    arrowCap(cx, cy, 'down', 'crsr-ud', '↓', 2),
    arrowCap(cx, cy, 'left', 'crsr-lr', '←', 3),
  ];
}

export const C16_FACE: CbmFace = {
  scene: { width: 18.75 * U + 2 * PAD, height: 5 * U + 2 * PAD, unit: 1 },
  keys: c16Keys(),
  badgeX: PAD + 1.45 * U,
};

export const PLUS4_FACE: CbmFace = {
  scene: { width: 16 * U + 2 * PAD, height: PLUS4_TOP + 5 * U + PAD, unit: 1 },
  keys: plus4Keys(),
  badgeX: PAD + U,
  lamp: { x: PAD + 0.95 * U, y: PLUS4_TOP + 4.7 * U, width: 14, height: 5 },
};
