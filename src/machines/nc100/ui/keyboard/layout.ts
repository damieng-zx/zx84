/**
 * What is printed on the 64 keys of an NC100 and an NC200, from photographs of UK
 * machines. The two are alike but for the NC200's Up key, which is white and
 * opens the spreadsheet.
 *
 * White legends sit at the top left of a cap, the shifted one above the plain
 * one. The green ones at the bottom right are the calculator's. The four coloured
 * caps are the ones the firmware's menus name by colour.
 */

import { NC100_KEYS, NC200_KEYS, type Nc100Cell } from '../../nc100-keyboard.ts';

export type Nc100KeyId = keyof typeof NC100_KEYS;

export interface Nc100KeyDef {
  readonly id: Nc100KeyId;
  readonly cell: Nc100Cell;
  /** The legends at the left, top to bottom. */
  readonly legends: readonly string[];
  /** The calculator's legend, in green. */
  readonly calc?: string;
  /** A word printed small, rather than a character. */
  readonly word?: true;
  /** A symbol that is drawn, not set in type. */
  readonly art?: 'tab' | 'shift' | 'return' | 'up' | 'left' | 'right' | 'down';
  readonly colour?: 'yellow' | 'red' | 'green' | 'blue' | 'white';
  /** The bar that a finger finds the home keys by. */
  readonly homing?: true;
  /** What a screen reader says, where the legends do not. */
  readonly label?: string;
}

type Extras = Omit<Nc100KeyDef, 'id' | 'cell' | 'legends'>;

const key = (id: Nc100KeyId, legends: readonly string[], extras: Extras = {}): Nc100KeyDef =>
  ({ id, cell: NC100_KEYS[id], legends, ...extras });

/** The keys along each row, left to right. Return is on row 2, and Up on row 4. */
export const NC100_KEY_ROWS_DRAWN: readonly (readonly Nc100KeyDef[])[] = [
  [
    key('Stop', ['Stop'], { word: true }),
    key(1, ['!', '1']), key(2, ['"', '2']), key(3, ['£', '3']),
    key(4, ['$', '4']), key(5, ['%', '5']),
    key(6, ['^', '6'], { calc: 'MRC' }),
    key(7, ['&', '7'], { calc: '7' }),
    key(8, ['*', '8'], { calc: '8' }),
    key(9, ['(', '9'], { calc: '9' }),
    key(0, [')', '0'], { calc: '÷' }),
    key('-', ['_', '-'], { calc: '+/−' }),
    key('=', ['+', '=']),
    key('DelRight', ['Del→'], { word: true, label: 'Delete right' }),
    key('DelLeft', ['←Del'], { word: true, label: 'Delete left' }),
  ],
  [
    key('Tab', [], { art: 'tab', label: 'Tab' }),
    key('Q', ['Q']), key('W', ['W']), key('E', ['E']), key('R', ['R']), key('T', ['T']),
    key('Y', ['Y'], { calc: 'M+' }),
    key('U', ['U'], { calc: '4' }),
    key('I', ['I'], { calc: '5' }),
    key('O', ['O'], { calc: '6' }),
    key('P', ['P'], { calc: 'X' }),
    key('[', ['{', '['], { calc: '%' }),
    key(']', ['}', ']']),
    key('Return', [], { art: 'return', label: 'Return' }),
  ],
  [
    key('CapsLock', ['Caps Lock'], { word: true }),
    key('A', ['A']), key('S', ['S']), key('D', ['D']),
    key('F', ['F'], { homing: true }),
    key('G', ['G']),
    key('H', ['H'], { calc: 'M−' }),
    key('J', ['J'], { calc: '1', homing: true }),
    key('K', ['K'], { calc: '2' }),
    key('L', ['L'], { calc: '3' }),
    key(';', [':', ';'], { calc: '−' }),
    key("'", ['@', "'"], { calc: '√' }),
    key('#', ['~', '#']),
  ],
  [
    key('ShiftLeft', [], { art: 'shift', label: 'Left Shift' }),
    key('Z', ['Z']), key('X', ['X']), key('C', ['C']), key('V', ['V']), key('B', ['B']),
    key('N', ['N'], { calc: 'CE/C' }),
    key('M', ['M'], { calc: '0' }),
    key(',', ['<', ','], { calc: '=' }),
    key('.', ['>', '.'], { calc: '•' }),
    key('/', ['?', '/'], { calc: '+' }),
    key('ShiftRight', [], { art: 'shift', label: 'Right Shift' }),
    key('Up', [], { art: 'up', label: 'Up' }),
  ],
  [
    key('Function', ['Function'], { word: true, colour: 'yellow' }),
    key('Control', ['Control'], { word: true }),
    key('Symbol', ['Symbol'], { word: true }),
    key('Space', [], { label: 'Space' }),
    key('\\', ['¦', '\\']),
    key('Menu', ['Secret', 'Menu'], { word: true }),
    key('Left', ['Word'], { word: true, art: 'left', colour: 'red', label: 'Word, left' }),
    key('Right', ['Calc'], { word: true, art: 'right', colour: 'green', label: 'Calc, right' }),
    key('Down', ['Diary'], { word: true, art: 'down', colour: 'blue', label: 'Diary, down' }),
  ],
];

/** The NC200's, in the same places. */
export const NC200_KEY_ROWS_DRAWN: readonly (readonly Nc100KeyDef[])[] =
  NC100_KEY_ROWS_DRAWN.map(row => row.map(k => ({
    ...k,
    ...(k.id === 'Up' ? { legends: ['Spread'], word: true, colour: 'white', label: 'Spread, up' } as const : {}),
    cell: NC200_KEYS[k.id],
  })));

/** Keys that change what another does. */
export const NC100_MODIFIERS: ReadonlySet<Nc100KeyId> =
  new Set<Nc100KeyId>(['ShiftLeft', 'ShiftRight', 'Function', 'Control', 'Symbol']);
