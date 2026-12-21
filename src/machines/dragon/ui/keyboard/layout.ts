/** Positions in key pitches from the Dragon Archive's Dragon32Keyboard4.JPG.
 * The two Shift caps close a single switch in the matrix. */
import { SHIFT, ENTER, type Cell } from '@/machines/shared/sam/keyboard.ts';
import { DRAGON_KEYS } from '../../keyboard.ts';

export interface DragonKeyDef {
  cell: Cell;
  main: string;
  shift?: string;
  region: 'char' | 'word' | 'arrow' | 'space';
  x: number;
  row: number;
  span: number;
}

function row(y: number, x: number, legends: string, shifted = ''): DragonKeyDef[] {
  return [...legends].map((ch, i) => ({
    cell: DRAGON_KEYS[ch].cell, main: ch === '0' ? 'Ø' : ch, shift: shifted[i]?.trim(),
    region: 'char', x: x + i, row: y, span: 1,
  }));
}

const cap = (cell: Cell, main: string, x: number, row: number, span = 1): DragonKeyDef =>
  ({ cell, main, x, row, span, region: !main ? 'space' : main.length === 1 ? 'arrow' : 'word' });

export const DRAGON_KEYS_COLS = 14;
export const DRAGON_KEYS_ROWS = 5;
export const DRAGON_CAPS = [
  ...row(0, 0.5, '1234567890:-', '!"#$%&\'() *='),
  cap([6, 2], 'BREAK', 12.5, 0),
  cap([5, 3], '↑', 0, 1),
  ...row(1, 1, 'QWERTYUIOP@'),
  cap([5, 5], '←', 12, 1), cap([5, 6], '→', 13, 1),
  cap([5, 4], '↓', 0.25, 2),
  ...row(2, 1.25, 'ASDFGHJKL;', '         +'),
  cap(ENTER, 'ENTER', 11.25, 2, 1.75), cap([6, 1], 'CLEAR', 13, 2),
  cap(SHIFT, 'SHIFT', 0.5, 3, 1.5),
  ...row(3, 2, 'ZXCVBNM,./', '       <>?'),
  cap(SHIFT, 'SHIFT', 12, 3, 1.5),
  cap([5, 7], '', 3, 4, 8),
];
