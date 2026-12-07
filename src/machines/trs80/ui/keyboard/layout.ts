/**
 * The TRS-80's keyboards, cap by cap: legends, matrix cells and where each
 * cap sits.
 *
 * Positions were measured from photographs of a Model I with the numeric
 * keypad (Deskthority wiki, "Radio Shack TRS-80 Model I", the Alps keyboard
 * photo) and a Model III (Homecomputermuseum, "Tandy TRS-80 Model III", the
 * top view), with the cap pitch as the unit and the ↑ cap's left edge at 0:
 *
 *   row 0  1 … 0 : - BREAK        starts 0.5
 *   row 1  ↑ Q … P @ ← →          starts 0
 *   row 2  ↓ A … L ; ENTER CLEAR  starts 0.2, ENTER two caps wide
 *   row 3  SHIFT Z … / SHIFT      SHIFTs 1.4 wide, left one at 0.27
 *   row 4  the space bar, from 2.7 to the right edge of the . (>) cap
 *
 * The two models' main blocks are the same. The keypad (7 8 9, 4 5 6, 1 2 3,
 * 0 . ENTER) sits half a row down at 15.3 on the Model I and level with the
 * main rows at 16.0 on the Model III, which also has the orange RESET button
 * to its right. Keypad caps are wired across the same matrix cells as the
 * main block's digits, '.' and ENTER.
 *
 * Cells are [row, bit] in keyboard.ts's matrix. The Model III gives the
 * right SHIFT a cell of its own (row 7 bit 1); the Model I wires both SHIFTs
 * to bit 0.
 */

import type { Trs80Model } from '@/machines/trs80/models.ts';

export type Trs80KeyRegion = 'char' | 'arrow' | 'word' | 'enter' | 'space' | 'reset';

export interface Trs80KeyDef {
  readonly id: string;
  /** Matrix cell, or null for RESET (not on the matrix). */
  readonly cell: readonly [number, number] | null;
  /** The main legend. */
  readonly main: string;
  /** The shifted legend printed above it. */
  readonly shift?: string;
  readonly region: Trs80KeyRegion;
  /** Left edge and row, in cap pitches; width in cap pitches. */
  readonly x: number;
  readonly row: number;
  readonly span: number;
}

const ROW_START = [0.5, 0, 0.2] as const;

function row(r: 0 | 1 | 2, caps: readonly [string, number, number, string?][], start: number = ROW_START[r]): Trs80KeyDef[] {
  return caps.map(([main, cr, cb, shift], i) => ({
    id: `m${r}-${i}`, cell: [cr, cb], main, shift, region: main.length > 1 ? 'word' : 'char',
    x: start + i, row: r, span: 1,
  }));
}

const arrow = (id: string, main: string, bit: number, x: number, r: number): Trs80KeyDef =>
  ({ id, cell: [6, bit], main, region: 'arrow', x, row: r, span: 1 });

/** The main block, both models; `rightShiftBit` is 1 on the Model III. */
function mainBlock(rightShiftBit: number): Trs80KeyDef[] {
  const top = row(0, [
    ['1', 4, 1, '!'], ['2', 4, 2, '"'], ['3', 4, 3, '#'], ['4', 4, 4, '$'], ['5', 4, 5, '%'],
    ['6', 4, 6, '&'], ['7', 4, 7, "'"], ['8', 5, 0, '('], ['9', 5, 1, ')'], ['\u00d8', 4, 0],
    [':', 5, 2, '*'], ['-', 5, 5, '='],
  ]);
  const qRow = row(1, [
    ['Q', 2, 1], ['W', 2, 7], ['E', 0, 5], ['R', 2, 2], ['T', 2, 4], ['Y', 3, 1], ['U', 2, 5],
    ['I', 1, 1], ['O', 1, 7], ['P', 2, 0], ['@', 0, 0],
  ], 1);
  const aRow = row(2, [
    ['A', 0, 1], ['S', 2, 3], ['D', 0, 4], ['F', 0, 6], ['G', 0, 7], ['H', 1, 0], ['J', 1, 2],
    ['K', 1, 3], ['L', 1, 4], [';', 5, 3, '+'],
  ], 1.2);
  const zRow: Trs80KeyDef[] = (
    [['Z', 3, 2], ['X', 3, 0], ['C', 0, 3], ['V', 2, 6], ['B', 0, 2], ['N', 1, 6], ['M', 1, 5],
      [',', 5, 4, '<'], ['.', 5, 6, '>'], ['/', 5, 7, '?']] as const
  ).map(([main, cr, cb, shift], i) => ({
    id: `m3-${i}`, cell: [cr, cb] as const, main, shift, region: 'char' as const, x: 1.67 + i, row: 3, span: 1,
  }));
  return [
    ...top,
    { id: 'break', cell: [6, 2], main: 'BREAK', region: 'word', x: 12.5, row: 0, span: 1 },
    arrow('up', '\u2191', 3, 0, 1),
    ...qRow,
    arrow('left', '\u2190', 5, 12, 1),
    arrow('right', '\u2192', 6, 13, 1),
    arrow('down', '\u2193', 4, 0.2, 2),
    ...aRow,
    { id: 'enter', cell: [6, 0], main: 'ENTER', region: 'enter', x: 11.2, row: 2, span: 2 },
    { id: 'clear', cell: [6, 1], main: 'CLEAR', region: 'word', x: 13.2, row: 2, span: 1 },
    { id: 'lshift', cell: [7, 0], main: 'SHIFT', region: 'word', x: 0.27, row: 3, span: 1.4 },
    ...zRow,
    { id: 'rshift', cell: [7, rightShiftBit], main: 'SHIFT', region: 'word', x: 11.67, row: 3, span: 1.4 },
    // The space bar ends under the right edge of the '.' (>) cap.
    { id: 'space', cell: [6, 7], main: '', region: 'space', x: 2.7, row: 4, span: zRow[8].x + 1 - 2.7 },
  ];
}

/** The keypad at (x, top row). */
function keypad(x: number, top: number): Trs80KeyDef[] {
  const digit = (d: number): readonly [number, number] => (d < 8 ? [4, d] : [5, d - 8]);
  const grid = [[7, 8, 9], [4, 5, 6], [1, 2, 3]];
  const keys: Trs80KeyDef[] = [];
  grid.forEach((digits, r) => digits.forEach((d, c) => keys.push({
    id: `pad${d}`, cell: digit(d), main: String(d), region: 'char', x: x + c, row: top + r, span: 1,
  })));
  keys.push(
    { id: 'pad0', cell: [4, 0], main: '\u00d8', region: 'char', x, row: top + 3, span: 1 },
    { id: 'paddot', cell: [5, 6], main: '.', region: 'char', x: x + 1, row: top + 3, span: 1 },
    { id: 'padenter', cell: [6, 0], main: 'ENTER', region: 'enter', x: x + 2, row: top + 3, span: 1 },
  );
  return keys;
}

export interface Trs80Deck {
  readonly keys: readonly Trs80KeyDef[];
  /** Width and height in cap pitches, keys only. */
  readonly cols: number;
  readonly rows: number;
}

export function trs80Deck(model: Trs80Model): Trs80Deck {
  if (model === 'trs80m3') {
    return {
      keys: [
        ...mainBlock(1),
        ...keypad(16, 0),
        { id: 'reset', cell: null, main: 'RESET', region: 'reset', x: 19.6, row: 0.4, span: 0.75 },
      ],
      cols: 20.35,
      rows: 5,
    };
  }
  return { keys: [...mainBlock(0), ...keypad(15.3, 0.5)], cols: 18.3, rows: 5 };
}
