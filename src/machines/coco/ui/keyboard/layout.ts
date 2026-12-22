/**
 * The Color Computer 2's and 3's keyboards, cap by cap: legends, matrix cells and
 * where each cap sits.
 *
 * Read off a photograph of a Colour Computer 2 (Wikimedia Commons, "TRS-80
 * Color Computer 2 (PAL) 4x3.jpg"; the NTSC boards' keyboard is laid out the
 * same way). The photo is taken at an angle, so the cap centres were fitted
 * with a perspective transform (RMS error under 2 px on 43 caps), solving for
 * each row's stagger. In cap pitches, with the 1 cap's centre at 0:
 *
 *   row 0     1 … 0 : - BREAK            the Q row starts 0.35 to the right
 *   row 1   ↑ Q … P @ ← →                the A row 0.40, the Z row 0.65
 *   row 2   ↓ A … L ; ENTER CLEAR        ENTER about 1.4 wide
 *   row 3 SHIFT Z … / SHIFT              the left SHIFT 1.5, the right 1.7
 *   row 4     the space bar, 1.6 to 9.2
 *
 * The narrower ↑ and ↓ caps (about 0.85) and the SHIFTs' widths are the
 * least sure: their edges were read to some 0.2 pitch.
 *
 * The arrows, SHIFTs, ENTER and CLEAR are the yellower caps, BREAK is red,
 * and the plate is navy.
 *
 * Cells are [row (PA bit), column (PB bit)] in keyboard.ts's matrix. Both
 * SHIFTs are the one cell.
 */

import {
  COCO3_ALT, COCO3_CTRL, COCO3_F1, COCO3_F2,
  COCO_BREAK, COCO_CLEAR, COCO_ENTER, COCO_SHIFT, type CocoCell,
} from '@/machines/coco/keyboard.ts';

export type CocoKeyRegion = 'char' | 'arrow' | 'word' | 'break' | 'space';

export interface CocoKeyDef {
  readonly id: string;
  readonly cell: CocoCell;
  /** The main legend. */
  readonly main: string;
  /** The shifted legend printed above it. */
  readonly shift?: string;
  /** A second name printed above the main one, for the same key. */
  readonly over?: string;
  readonly region: CocoKeyRegion;
  /** Left edge and row, in cap pitches (0 is the left edge of the 1 cap's
   *  pitch, so its centre is at 0.5); width in cap pitches. */
  readonly x: number;
  readonly row: number;
  readonly span: number;
}

/** Each row's first ordinary cap, from the fit. A cap at x has its left
 *  edge there, so the specials' x below are the fit's left edges plus 0.5. */
const STAGGER = [0, 0.35, 0.4, 0.65] as const;
/** Everything moves right so the left SHIFT starts at 0. */
const LEFT = 0.85;

function row(r: 0 | 1 | 2 | 3, caps: readonly [string, number, number, string?][]): CocoKeyDef[] {
  return caps.map(([main, cr, cc, shift], i) => ({
    id: `k${r}-${i}`, cell: [cr, cc], main, shift, region: 'char', x: LEFT + STAGGER[r] + i, row: r, span: 1,
  }));
}

const special = (id: string, cell: CocoCell, main: string, region: CocoKeyRegion, x: number, r: number, span = 1): CocoKeyDef =>
  ({ id, cell, main, region, x: LEFT + x, row: r, span });

export const COCO_KEYS: readonly CocoKeyDef[] = [
  ...row(0, [
    ['1', 4, 1, '!'], ['2', 4, 2, '"'], ['3', 4, 3, '#'], ['4', 4, 4, '$'], ['5', 4, 5, '%'],
    ['6', 4, 6, '&'], ['7', 4, 7, "'"], ['8', 5, 0, '('], ['9', 5, 1, ')'], ['\u00d8', 4, 0],
    [':', 5, 2, '*'], ['-', 5, 5, '='],
  ]),
  special('break', COCO_BREAK, 'BREAK', 'break', 12.1, 0),
  special('up', [3, 3], '\u21e7', 'arrow', -0.5, 1, 0.85),
  ...row(1, [
    ['Q', 2, 1], ['W', 2, 7], ['E', 0, 5], ['R', 2, 2], ['T', 2, 4], ['Y', 3, 1], ['U', 2, 5],
    ['I', 1, 1], ['O', 1, 7], ['P', 2, 0], ['@', 0, 0],
  ]),
  special('left', [3, 5], '\u21e6', 'arrow', 11.5, 1),
  special('right', [3, 6], '\u21e8', 'arrow', 12.5, 1),
  special('down', [3, 4], '\u21e9', 'arrow', -0.45, 2, 0.85),
  ...row(2, [
    ['A', 0, 1], ['S', 2, 3], ['D', 0, 4], ['F', 0, 6], ['G', 0, 7], ['H', 1, 0], ['J', 1, 2],
    ['K', 1, 3], ['L', 1, 4], [';', 5, 3, '+'],
  ]),
  special('enter', COCO_ENTER, 'ENTER', 'word', 10.45, 2, 1.4),
  special('clear', COCO_CLEAR, 'CLEAR', 'word', 11.9, 2, 0.95),
  special('lshift', COCO_SHIFT, 'SHIFT', 'word', -0.85, 3, 1.5),
  ...row(3, [
    ['Z', 3, 2], ['X', 3, 0], ['C', 0, 3], ['V', 2, 6], ['B', 0, 2], ['N', 1, 6], ['M', 1, 5],
    [',', 5, 4, '<'], ['.', 5, 6, '>'], ['/', 5, 7, '?'],
  ]),
  special('rshift', COCO_SHIFT, 'SHIFT', 'word', 10.65, 3, 1.7),
  special('space', [3, 7], '', 'space', 2.1, 4, 7.6),
];

/** Width and height in cap pitches, keys only. */
export const COCO_KEYS_COLS = LEFT + 13.5;
/** The Color Computer 3's keys span more, from ALT to F2. */
export const COCO3_KEYS_COLS = 14.5;
export const COCO_KEYS_ROWS = 5;

/**
 * The Color Computer 3's 57 keys. It gains ALT, CTRL, F1 and F2, moves CLEAR
 * beside @ and the arrows into a diamond, and names BREAK ESC as well.
 *
 * Read off a photograph taken from nearly overhead (Wikimedia Commons, "TRS-80
 * Color Computer 3"). With each row scaled about the photo's vanishing line,
 * every cap falls within 0.06 pitch of a quarter-pitch grid, so that is what
 * these are. Here 0 is ALT's left edge; the 1 cap starts half a pitch in.
 */
const matrixCell = (main: string): CocoCell => {
  const found = COCO_KEYS.find((key) => key.main === main);
  if (!found) throw new Error(`No Color Computer 2 key: ${main}`);
  return found.cell;
};

function row3(r: number, x: number, caps: readonly (readonly [string, string?])[]): CocoKeyDef[] {
  return caps.map(([main, shift], i) => ({
    id: `c3-${r}-${i}`, cell: matrixCell(main === '0' ? '\u00d8' : main), main, shift, region: 'char', x: x + i, row: r, span: 1,
  }));
}

const special3 = (id: string, cell: CocoCell, main: string, region: CocoKeyRegion, x: number, r: number, span = 1, over?: string): CocoKeyDef =>
  ({ id: `c3-${id}`, cell, main, region, x, row: r, span, over });

const letters = (text: string) => [...text].map((ch) => [ch] as const);

export const COCO3_KEYS: readonly CocoKeyDef[] = [
  ...row3(0, 0.5, [
    ['1', '!'], ['2', '"'], ['3', '#'], ['4', '$'], ['5', '%'], ['6', '&'], ['7', "'"], ['8', '('], ['9', ')'],
    ['0'], [':', '*'], ['-', '='],
  ]),
  special3('break', COCO_BREAK, 'BREAK', 'break', 13.5, 0, 1, 'ESC'),
  special3('alt', COCO3_ALT, 'ALT', 'word', 0, 1),
  ...row3(1, 1, letters('QWERTYUIOP@')),
  special3('clear', COCO_CLEAR, 'CLEAR', 'word', 12, 1),
  special3('up', matrixCell('\u21e7'), '\u2191', 'arrow', 13, 1),
  special3('ctrl', COCO3_CTRL, 'CTRL', 'word', 0.25, 2),
  ...row3(2, 1.25, [...letters('ASDFGHJKL'), [';', '+']]),
  special3('enter', COCO_ENTER, 'ENTER', 'word', 11.25, 2, 1.25),
  special3('left', matrixCell('\u21e6'), '\u2190', 'arrow', 12.5, 2),
  special3('right', matrixCell('\u21e8'), '\u2192', 'arrow', 13.5, 2),
  special3('lshift', COCO_SHIFT, 'SHIFT', 'word', 0.5, 3, 1.25),
  ...row3(3, 1.75, [...letters('ZXCVBNM'), [',', '<'], ['.', '>'], ['/', '?']]),
  special3('rshift', COCO_SHIFT, 'SHIFT', 'word', 11.75, 3, 1.25),
  special3('down', matrixCell('\u21e9'), '\u2193', 'arrow', 13, 3),
  special3('space', matrixCell(''), '', 'space', 2.75, 4, 8),
  special3('f1', COCO3_F1, 'F1', 'word', 12.5, 4),
  special3('f2', COCO3_F2, 'F2', 'word', 13.5, 4),
];
