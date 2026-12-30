/**
 * The TI-99/4A's 48 keys, in key pitches, measured from two square-on photographs
 * on Wikimedia Commons: "TI-99-4A Tastaturfeld.jpg" (the keys and the legends on
 * their fronts) and "Texas Instruments TI-99-4A (white bg).jpg" (the case, the
 * strip above the keys and the badges).
 */

import { ti99Cell, type Cell } from '../../ti99-keyboard.ts';

export interface Ti99Key {
  readonly id: string;
  /** Null for ALPHA LOCK, a switch outside the matrix. */
  readonly cell: Cell | null;
  readonly main: string;
  readonly shift?: string;
  /** Printed on the front of the cap, and typed with FCTN: a character, or an
   *  arrow by its name. */
  readonly front?: string;
  /** The dot on the front of the cap. */
  readonly dot?: 'red' | 'yellow' | 'blue';
  /** SHIFT, FCTN, CTRL and ALPHA LOCK stay down when they are clicked. */
  readonly latch?: boolean;
  readonly x: number;
  readonly row: number;
  readonly span: number;
}

export const TI99_COLUMNS = 11.75;
export const TI99_ROWS = 5;

const FRONT: Readonly<Record<string, string>> = {
  W: '~', E: 'up', R: '[', T: ']', U: '_', I: '?', O: "'", P: '"',
  A: '|', S: 'left', D: 'right', F: '{', G: '}', Z: '\\', X: 'down', C: '`',
};

function cellOf(legend: string): Cell {
  const cell = ti99Cell(legend.toLowerCase());
  if (!cell) throw new Error(`The TI-99/4A has no ${legend} key`);
  return cell;
}

function row(y: number, x: number, legends: string, shifted = ''): Ti99Key[] {
  return [...legends].map((legend, i) => ({
    id: legend, cell: cellOf(legend), main: legend === '0' ? 'Ø' : legend, shift: shifted[i]?.trim() || undefined,
    front: FRONT[legend], x: x + i, row: y, span: 1,
  }));
}

const word = (id: string, main: string, cell: Cell | null, x: number, y: number, more: Partial<Ti99Key> = {}): Ti99Key =>
  ({ id, main, cell, x, row: y, span: 1, ...more });

const FCTN: Cell = [0, 4], SHIFT: Cell = [0, 5], CTRL: Cell = [0, 6];

export const TI99_KEYS: readonly Ti99Key[] = [
  ...row(0, 0, '1234567890=', '!@#$%^&*()+'),
  ...row(1, 0.5, 'QWERTYUIOP/', '          -'),
  ...row(2, 0.75, 'ASDFGHJKL;', '         :'),
  word('enter', 'ENTER', cellOf('\n'), 10.75, 2, { dot: 'yellow' }),
  word('shift-left', 'SHIFT', SHIFT, 0.25, 3, { latch: true }),
  ...row(3, 1.25, 'ZXCVBNM,.', '       <>'),
  word('shift-right', 'SHIFT', SHIFT, 10.25, 3, { latch: true, span: 1.5 }),
  word('alpha-lock', 'ALPHA\nLOCK', null, 0.25, 4, { latch: true }),
  word('ctrl', 'CTRL', CTRL, 1.25, 4, { latch: true, dot: 'red' }),
  word('space', '', cellOf(' '), 2.25, 4, { span: 8 }),
  word('fctn', 'FCTN', FCTN, 10.25, 4, { latch: true, dot: 'blue' }),
];

/** What the strip above the number keys says each does with FCTN. The one for 0
 *  is blank, and so is the row above, which was for what CTRL does. */
export const TI99_STRIP = ['DEL', 'INS', 'ERASE', 'CLEAR', 'BEGIN', "PROC'D", 'AID', 'REDO', 'BACK', '', 'QUIT'] as const;
