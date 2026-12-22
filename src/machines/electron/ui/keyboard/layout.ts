/**
 * Acorn Electron keyboard keys — matrix cells and legends, read off
 * photographs of the machine.
 *
 * The 56 keys are all one cream plastic with brown print: the key's own
 * character (and what SHIFT types) on top, and on the front the BASIC keyword or
 * function key that FUNC gives. The two SHIFT keys share a matrix cell; CAPS LK
 * and FUNC are one key, with CTRL below it. The cursor keys carry symbols: the
 * left of each pair is typed with SHIFT, the right with CTRL. BREAK has no
 * matrix cell: it resets the CPU.
 */

import { ELK_KEYS, type ElectronKeyName } from '@/machines/electron/electron-keyboard-matrix.ts';

export interface ElectronKeyDef {
  readonly id: string;
  /** [column, row] in the keyboard matrix, or null for BREAK. */
  readonly cell: readonly [number, number] | null;
  /** Primary legend; may contain '\n'. */
  readonly main: string;
  /** Printed above the primary legend: one symbol, or a cursor key's two. */
  readonly shift?: string;
  /** Printed on the front of the cap: what FUNC gives. */
  readonly front?: string;
}

function key(
  id: string, name: ElectronKeyName | null, main: string, shift?: string, front?: string,
): ElectronKeyDef {
  return { id, cell: name ? ELK_KEYS[name] : null, main, shift, front };
}

const letter = (name: ElectronKeyName, front: string) =>
  key(name, name, name.toUpperCase(), undefined, front);

export const ELECTRON_KEYS: readonly ElectronKeyDef[] = [
  // Number row.
  key('escape', 'escape', 'ESCAPE'),
  key('1', '1', '1', '!', 'f1'), key('2', '2', '2', '"', 'f2'), key('3', '3', '3', '#', 'f3'),
  key('4', '4', '4', '$', 'f4'), key('5', '5', '5', '%', 'f5'), key('6', '6', '6', '&', 'f6'),
  key('7', '7', '7', "'", 'f7'), key('8', '8', '8', '(', 'f8'), key('9', '9', '9', ')', 'f9'),
  key('0', '0', 'Ø', '@', 'f0'),
  key('minus', 'minus', '-', '='),
  key('left', 'left', '←', '^ ~'),
  key('right', 'right', '→', '¦ \\'),
  key('break', null, 'BREAK'),

  // Q row.
  key('func', 'func', 'CAPS LK\nFUNC'),
  letter('q', 'LOCAL'), letter('w', 'RESTOR'), letter('e', 'ELSE'), letter('r', 'RUN↵'),
  letter('t', 'THEN'), letter('y', 'REPEAT'), letter('u', 'UNTIL'), letter('i', 'INPUT'),
  letter('o', 'OLD↵'), letter('p', 'PLOT'),
  key('up', 'up', '↑', '£ {'),
  key('down', 'down', '↓', '_ }'),
  key('copy', 'copy', 'COPY', '[ ]'),

  // A row.
  key('ctrl', 'ctrl', 'CTRL'),
  letter('a', 'AUTO'), letter('s', 'STEP'), letter('d', 'DRAW'), letter('f', 'FOR'),
  letter('g', 'GOTO'), letter('h', 'DEG'), letter('j', 'RAD'), letter('k', 'CHAIN'),
  letter('l', 'LIST'),
  key('semicolon', 'semicolon', ';', '+'),
  key('colon', 'colon', ':', '*'),
  key('return', 'return', 'RETURN'),

  // Z row.
  key('shift-left', 'shift', 'SHIFT'),
  letter('z', 'END'), letter('x', 'PROC'), letter('c', 'COLOUR'), letter('v', 'VDU'),
  letter('b', 'RENUM'), letter('n', 'NEXT'), letter('m', 'MODE'),
  key('comma', 'comma', ',', '<', 'LOAD'),
  key('period', 'period', '.', '>', 'SAVE'),
  key('slash', 'slash', '/', '?', 'PRINT'),
  key('shift-right', 'shift', 'SHIFT'),
  key('delete', 'delete', 'DELETE'),

  // Space bar.
  key('space', 'space', ''),
];

export const ELECTRON_KEY_INDEX: ReadonlyMap<string, ElectronKeyDef> =
  new Map(ELECTRON_KEYS.map(k => [k.id, k]));
