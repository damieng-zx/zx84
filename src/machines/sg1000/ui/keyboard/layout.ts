/**
 * The SC-3000's 64 keys: 63 in the matrix, and RESET, which is not. Legends and
 * positions are from photographs: of an export machine (Wikimedia Commons,
 * `Sega_SC-3000.jpg` and `Sega_SC-3000_wb.jpg`), measured with the perspective
 * taken out, and of a Japanese one from straight above (AKIBA PC Hotline!,
 * 25 December 2019). What each key types was then read from both BASIC ROMs.
 *
 * A cap carries its character, the shifted one above, a second letter at the
 * lower right and up to two graphics (GRAPH, and GRAPH with SHIFT) at the upper
 * right. The second letter is accented or Greek on the export machine (ENG/DIER'S)
 * and a kana, in the JIS arrangement, on the Japanese one. The BASIC keyword
 * FUNC types is on the plate behind.
 */

import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';
import type { LatchCell, LatchMode } from '@/ui/keyboard/latch-keyboard.ts';
import { SG_KEYS } from '../../sg1000-keyboard.ts';
import type { SgGraphic } from './graphics.tsx';

/** A small character, and where the corner of its square is on the cap. */
export interface SgMark { readonly text: string; readonly x: number; readonly y: number }

export interface SgCap {
  readonly id: string;
  /** Empty for RESET, which pulls the NMI. */
  readonly cells: readonly LatchCell[];
  readonly box: SceneBox;
  readonly style: 'main' | 'control' | 'reset';
  readonly main: string;
  readonly shift?: string;
  /** The accented or Greek letter of an export cap, or the kana of a Japanese one. */
  readonly second?: string;
  /** Printed above the second letter. */
  readonly mark?: SgMark;
  readonly graphics?: readonly SgGraphic[];
  /** Printed on the plate above the cap. */
  readonly plate?: string;
  readonly latch?: LatchMode;
}

/** One key's width, and its height with the plate. */
const U = 40;
const GAP = 2;
/** Q's left edge. */
const LEFT = 87;
const TOP = 30;
/** The case below the bottom row, down to its front edge. */
const BELOW = 62;

export const SG_SCENE = { width: 752, height: TOP + 5 * U - GAP + BELOW } as const;
/** The groove cut round the keys, open where it meets the vents. */
export const SG_GROOVE = { left: 20, right: 733, bottom: TOP + 5 * U - GAP + 27 } as const;
/** The POWER lamp has a plate of its own between BREAK and RESET. */
export const SG_POWER_PLATE = box(13.8, 0, 0.9);

function box(x: number, row: number, width = 1, rows = 1): SceneBox {
  return { x: LEFT + x * U, y: TOP + row * U, width: width * U - GAP, height: rows * U - GAP };
}

type Main = readonly [
  main: string, cell: LatchCell, plate: string, seconds: string, shift?: string, graphics?: readonly SgGraphic[],
];

/** Each row with the position of its first key, in units from Q's left edge. The
 *  second letters are the export machine's, then the Japanese one's. */
const MAIN_ROWS: readonly { readonly x: number; readonly keys: readonly Main[] }[] = [
  { x: -0.5, keys: [
    ['1', [0, 0], 'GOTO', 'Â ヌ', '!', ['cross']],
    ['2', [1, 0], 'GOSUB', 'Ǎ フ', '"', ['horizontal']],
    ['3', [2, 0], 'RETURN', 'Ê ア', '#', ['vertical']],
    ['4', [3, 0], 'SCREEN', 'Ě ウ', '$', ['spade']],
    ['5', [4, 0], 'POSITION', 'Ë エ', '%', ['heart']],
    ['6', [5, 0], 'COLOR', 'Ē オ', '&', ['diamond']],
    ['7', [6, 0], 'LINE', 'Û ヤ', '′', ['club']],
    ['8', [0, 8], 'PSET', 'Ǔ ユ', '(', ['up']],
    ['9', [1, 8], 'SAVE"', 'Ǐ ヨ', ')', ['left']],
    ['0', [2, 8], 'LOAD"', 'Ô ワ'],
    ['-', [3, 8], 'VERIFY"', 'Ǒ ホ', '=', ['rising']],
    ['^', [4, 8], 'AUTO', 'O̧ ヘ', '~', ['diagonals']],
    ['¥', [5, 8], 'RUN', '£ ー', '¦', ['falling']],
  ] },
  { x: 0, keys: [
    ['Q', [0, 1], 'REM', 'Á タ', undefined, ['tee-right', 'box-lower-right']],
    ['W', [1, 1], 'DATA', 'À テ', undefined, ['tee-down', 'box-lower-left']],
    ['E', [2, 1], 'READ', 'É イ', undefined, ['arc-lower-right', 'half-lower-right']],
    ['R', [3, 1], 'RESTORE', 'È ス', undefined, ['arc-lower-left', 'half-lower-left']],
    ['T', [4, 1], 'INPUT', 'Ñ カ', undefined, ['wave-vertical', 'band-vertical']],
    ['Y', [5, 1], 'DIM', 'N̂ ン', undefined, ['car-up', 'man']],
    ['U', [6, 1], 'FOR', 'Ú ナ', undefined, ['circle']],
    ['I', [0, 7], 'TO', 'Ù ニ'],
    ['O', [1, 7], 'STEP', 'Ì ラ'],
    ['P', [2, 7], 'NEXT', 'Ó セ'],
    ['@', [3, 7], 'IF', 'Ò ゛', '‵'],
    ['[', [4, 7], 'THEN', 'ϕ ゜', '{'],
  ] },
  { x: 0.25, keys: [
    ['A', [0, 2], 'CHR$(', 'Ä チ', undefined, ['tee-up', 'box-upper-right']],
    ['S', [1, 2], 'STR$(', 'Å ト', undefined, ['tee-left', 'box-upper-left']],
    ['D', [2, 2], 'TIME$', 'Ã シ', undefined, ['arc-upper-right', 'half-upper-right']],
    ['F', [3, 2], 'LEFT$(', 'Ā ハ', undefined, ['arc-upper-left', 'half-upper-left']],
    ['G', [4, 2], 'RIGHT$(', 'α キ', undefined, ['wave-horizontal', 'band-horizontal']],
    ['H', [5, 2], 'MID$(', 'β ク', undefined, ['car-side', 'checks']],
    ['J', [6, 2], 'SIN(', 'θ マ', undefined, ['disc', 'face']],
    ['K', [0, 6], 'COS(', 'Ü ノ', undefined, ['elephant']],
    ['L', [1, 6], 'TAN(', 'Í リ'],
    [';', [2, 6], 'RAD(', 'Ï レ', '+'],
    [':', [3, 6], 'PRINT', 'Ö ケ', '*'],
    [']', [4, 6], 'LIST', 'Σ ム', '}'],
  ] },
  { x: 0.75, keys: [
    ['Z', [0, 3], 'ASC(', 'μ ツ', undefined, ['eighth-bottom', 'eighth-right']],
    ['X', [1, 3], 'VAL(', 'Λ サ', undefined, ['quarter-bottom', 'quarter-right']],
    ['C', [2, 3], 'SQR(', 'Ç ソ', undefined, ['half-bottom', 'half-right']],
    ['V', [3, 3], 'EXP(', '¿ ヒ', undefined, ['stipple', 'solid']],
    ['B', [4, 3], 'LOG(', '¡ コ', undefined, ['half-top', 'half-left']],
    ['N', [5, 3], 'ABS(', 'Æ ミ', undefined, ['quarter-top', 'quarter-left']],
    ['M', [6, 3], 'INT(', 'Ω モ', undefined, ['eighth-top', 'eighth-left']],
    [',', [0, 5], 'SGN(', 'Ū ネ', '<'],
    ['.', [1, 5], 'RND(', 'Î ル', '>'],
    ['/', [2, 5], 'FRE', 'Ī メ', '?'],
    ['π', [3, 5], 'PI', 'Õ ロ', undefined, ['divide']],
  ] },
];

function control(
  id: string, cell: LatchCell, main: string, where: SceneBox, plate?: string, latch?: LatchMode,
): SgCap {
  return { id, cells: [cell], box: where, style: 'control', main, plate, latch };
}

const CONTROLS: readonly SgCap[] = [
  control('func', SG_KEYS.func, 'FUNC', box(-1, 1), undefined, 'oneshot'),
  control('ctrl', SG_KEYS.ctrl, 'CTRL', box(-1, 2, 1.25), undefined, 'oneshot'),
  control('shift-left', SG_KEYS.shift, 'SHIFT', box(-0.85, 3, 1.6), undefined, 'oneshot'),
  control('shift-right', SG_KEYS.shift, 'SHIFT', box(11.75, 3, 1.5), undefined, 'oneshot'),
  control('graph', SG_KEYS.graph, 'GRAPH', box(1.2, 4), '✱', 'oneshot'),
  control('eng', SG_KEYS.engDiers, 'ENG\nDIER\'S', box(2.4, 4), '■ ■'),
  { id: 'space', cells: [SG_KEYS.space], box: box(3.7, 4, 5), style: 'main', main: '' },
  control('home', SG_KEYS.home, 'HOME\nCLR', box(9, 4), 'CLS'),
  control('del', SG_KEYS.del, 'INS\nDEL', box(10.2, 4), 'DELETE'),
  control('cr', SG_KEYS.enter, 'CR', box(12.25, 1, 1, 2)),
  control('break', SG_KEYS.break, '⇂ ↿\nBREAK', box(12.8, 0)),
  { id: 'reset', cells: [], box: box(14.7, 0), style: 'reset', main: 'RESET' },
  control('up', SG_KEYS.up, '↑', box(14.2, 1)),
  control('left', SG_KEYS.left, '←', box(13.7, 2)),
  control('right', SG_KEYS.right, '→', box(14.7, 2)),
  control('down', SG_KEYS.down, '↓', box(14.2, 3)),
];

/** GRAPH types these only on the Japanese machine. */
const KANJI: Readonly<Record<string, SgGraphic>> = {
  U: 'fire', I: 'water', O: 'wood', P: 'metal', '@': 'earth', L: 'year', ';': 'moon', ':': 'sun',
};
/** SHIFT with the kana. The small kana are typed so too, but not printed. */
const KANA_MARKS: Readonly<Record<string, SgMark>> = {
  0: { text: 'ヲ', x: 16.2, y: 6.6 },
  '[': { text: '「', x: 13, y: 6.4 },
  ']': { text: '」', x: 21.6, y: 7.8 },
  ',': { text: '、', x: 22.4, y: 6.4 },
  '.': { text: '。', x: 22, y: 6 },
  '/': { text: '・', x: 20.5, y: 8.8 },
};
/** Two of them are still on the export caps, though nothing types them there. */
const EXPORT_MARKS: Readonly<Record<string, SgMark>> = { ',': KANA_MARKS[','], '/': KANA_MARKS['/'] };

/** Every cap. The Japanese machine has a yen sign where the export has the pound. */
export function sgCaps(exported: boolean): SgCap[] {
  const main = MAIN_ROWS.flatMap(({ x, keys }, row) => keys.map(
    ([legend, cell, plate, seconds, shift, graphics = []], i): SgCap => ({
      id: legend, cells: [cell], box: box(x + i, row), style: 'main',
      // The pi is printed above, with nothing below it, as the export's pound key is.
      main: legend === 'π' || (legend === '¥' && exported) ? '' : legend,
      shift: legend === 'π' ? 'π' : shift, plate,
      graphics: exported || !KANJI[legend] ? graphics : [...graphics, KANJI[legend]],
      second: seconds.split(' ')[exported ? 0 : 1],
      mark: (exported ? EXPORT_MARKS : KANA_MARKS)[legend],
    })));
  return [...main, ...CONTROLS.map(cap => cap.id === 'eng' && !exported ? { ...cap, main: '英　カ\n数　ナ' } : cap)];
}
