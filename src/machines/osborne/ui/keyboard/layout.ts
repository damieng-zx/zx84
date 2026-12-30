/**
 * The Osborne 1's keyboard, cap by cap: legends, matrix cells and places.
 *
 * Places are from figure 6-1 of the Osborne 1 Service Manual (2F00040-00, 2nd
 * edition), measured in key pitches from the left edge of CTRL:
 *
 *   row 0  ESC 1 … 0 - = [ ↑          from 0.2
 *   row 1  TAB Q … P \ ' ← →          from 0.2, TAB 1.5 wide
 *   row 2  CTRL CAPS LOCK A … ; RETURN ↓    RETURN 2.07 wide
 *   row 3  SHIFT Z … / SHIFT          from 1.0, SHIFTs 1.45 and 1.6 wide
 *   row 4  the space bar, from the left edge of X to the left edge of /
 *   pad    three by four from 16.9, level with rows 0 to 3
 *
 * The legends are those of the blue machine of 1982 on, from photographs on
 * Wikimedia Commons ("Osborne OCC1, personal computer, 1981.jpg" and "Osborne 1
 * keyboard closeup.jpg"). Its CAPS LOCK is the manuals' ALPHA LOCK. The pad is
 * wired across the main keys.
 *
 * Cells are [row, bit] in keyboard.ts's matrix.
 */

import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';
import { ALPHA_LOCK, type OsborneCell } from '../../keyboard.ts';

export type OsborneArrow = 'up' | 'down' | 'left' | 'right';

export interface OsborneKeyDef {
  readonly id: string;
  readonly cell: OsborneCell;
  /** The legend, a line to each entry; empty on the space bar and the arrows. */
  readonly main: readonly string[];
  /** The legend above it. */
  readonly shift?: string;
  readonly arrow?: OsborneArrow;
  /** `hold` keys stay down until the next key; `lock` until pushed again. */
  readonly action?: 'hold' | 'lock';
  /** Left edge, row and width in key pitches. */
  readonly x: number;
  readonly row: number;
  readonly span: number;
}

type Cap = Omit<OsborneKeyDef, 'x' | 'row' | 'span'> & { readonly span?: number };

/** Lay caps side by side from `x`. */
function run(row: number, x: number, caps: readonly Cap[]): OsborneKeyDef[] {
  return caps.map(cap => {
    const key = { ...cap, x, row, span: cap.span ?? 1 };
    x += key.span;
    return key;
  });
}

/** Single-pitch character keys: `[legend, shifted legend]` on consecutive cells given one by one. */
const chars = (...caps: [main: string, row: number, bit: number, shift?: string][]): Cap[] =>
  caps.map(([main, row, bit, shift]) => ({ id: main, cell: [row, bit], main: [main], shift }));

const letters = (text: string, cells: readonly OsborneCell[]): Cap[] =>
  [...text].map((ch, i) => ({ id: ch, cell: cells[i], main: [ch], ...(ch === 'G' ? { shift: 'BELL' } : {}) }));

const word = (id: string, cell: OsborneCell, main: string, span = 1): Cap => ({ id, cell, main: main.split(' '), span });
const arrow = (id: OsborneArrow, cell: OsborneCell): Cap => ({ id, cell, main: [], arrow: id });
/** Consecutive bits of one matrix row. */
const cells = (row: number, first: number, count: number): OsborneCell[] =>
  Array.from({ length: count }, (_, i) => [row, first + i] as const);

const PAD_X = 16.87;
const pad = (row: number, main: readonly string[], at: readonly OsborneCell[]): OsborneKeyDef[] =>
  run(row, PAD_X, main.map((m, i) => ({ id: `pad ${m}`, cell: at[i], main: [m] })));

export const OSBORNE_KEYS: readonly OsborneKeyDef[] = [
  ...run(0, 0.21, [
    word('ESC', [0, 0], 'ESC'),
    ...chars(
      ['1', 1, 0, '!'], ['2', 1, 1, '@'], ['3', 1, 2, '#'], ['4', 1, 3, '$'], ['5', 1, 4, '%'], ['6', 1, 5, '^'],
      ['7', 1, 6, '&'], ['8', 1, 7, '*'], ['9', 5, 7, '('], ['0', 5, 2, ')'], ['-', 6, 2, '_'], ['=', 6, 7, '+'],
      ['[', 0, 7, ']'],
    ),
    arrow('up', [5, 0]),
  ]),
  ...run(1, 0.19, [
    word('TAB', [0, 1], 'TAB', 1.49),
    ...letters('QWERTYUIOP', [...cells(2, 0, 8), [5, 6], [5, 5]]),
    ...chars(['\\', 6, 5, '|'], ['\'', 0, 6, '"']),
    arrow('left', [5, 1]),
    arrow('right', [6, 0]),
  ]),
  ...run(2, 0, [
    { ...word('CTRL', [0, 2], 'CTRL'), action: 'hold' },
    { ...word('CAPS LOCK', ALPHA_LOCK, 'CAPS LOCK'), action: 'lock' },
    ...letters('ASDFGHJKL', [...cells(3, 0, 8), [6, 6]]),
    ...chars([';', 6, 4, ':']),
    word('RETURN', [0, 5], 'RETURN', 2.07),
    arrow('down', [6, 1]),
  ]),
  ...run(3, 1.02, [
    { ...word('SHIFT', [0, 4], 'SHIFT', 1.45), action: 'hold' },
    ...letters('ZXCVBNM', cells(4, 0, 7)),
    ...chars([',', 4, 7, '<'], ['.', 5, 4, '>'], ['/', 6, 3, '?']),
    { ...word('SHIFT', [0, 4], 'SHIFT', 1.6), id: 'right SHIFT', action: 'hold' },
  ]),
  { id: 'SPACE', cell: [5, 3], main: [], x: 3.47, row: 4, span: 8 },
  ...pad(0, ['7', '8', '9'], [[1, 6], [1, 7], [5, 7]]),
  ...pad(1, ['4', '5', '6'], cells(1, 3, 3)),
  ...pad(2, ['1', '2', '3'], cells(1, 0, 3)),
  ...pad(3, ['0', '.', 'ENTER'], [[5, 2], [5, 4], [0, 5]]),
];

// ── The scene, in design units ─────────────────────────────────────────────

export const PITCH = 40;
const CAP = 38;
/** The cream rim of the case round the blue plate. */
export const RIM = 9;
const KEYS_X = RIM + 46;
const KEYS_Y = 58;

export const keyBox = (key: OsborneKeyDef): SceneBox => ({
  x: KEYS_X + key.x * PITCH, y: KEYS_Y + key.row * PITCH, width: key.span * PITCH - (PITCH - CAP), height: CAP,
});

const PAD_RIGHT = KEYS_X + (PAD_X + 3) * PITCH - (PITCH - CAP);
/** The badge, 3.37 pitches long, centred on the pad and 0.58 of a pitch from it. */
export const badgeBox = (aspect: number): SceneBox => {
  const height = 3.37 * PITCH;
  return { x: PAD_RIGHT + 0.58 * PITCH, y: KEYS_Y + (4 * PITCH - (PITCH - CAP) - height) / 2, width: height / aspect, height };
};

export const OSBORNE_SCENE = { width: 948, height: 312 } as const;

/** The holes in the plate: one a row, and the pad's. */
export const OSBORNE_WELLS: readonly SceneBox[] = [0, 1, 2, 3, 4, 'pad'].map(at => {
  const row = OSBORNE_KEYS.filter(k => (k.x >= PAD_X ? 'pad' : k.row) === at).map(keyBox);
  const left = Math.min(...row.map(b => b.x)) - 2, right = Math.max(...row.map(b => b.x + b.width)) + 2;
  const top = Math.min(...row.map(b => b.y)) - 2, bottom = Math.max(...row.map(b => b.y + b.height)) + 2;
  return { x: left, y: top, width: right - left, height: bottom - top };
});

/** The trough above the keys that the cable and a pen lie in. */
export const TROUGH: SceneBox = { x: 48, y: RIM + 9, width: OSBORNE_SCENE.width - 96, height: 25 };

/** The blue plate: a rectangle with the two latches let into its lower edge. */
export const PLATE_PATH = (() => {
  const { width, height } = OSBORNE_SCENE;
  const [l, t, r, b] = [RIM, RIM, width - RIM, height - RIM];
  const notch = (x: number): string => `H${x + 46}L${x + 41} ${b - 12}H${x - 41}L${x - 46} ${b}`;
  const at = (r - l) * 0.19;
  return `M${l + 6} ${t}H${r - 6}Q${r} ${t} ${r} ${t + 6}V${b - 6}Q${r} ${b} ${r - 6} ${b}`
    + `${notch(r - at)}${notch(l + at)}H${l + 6}Q${l} ${b} ${l} ${b - 6}V${t + 6}Q${l} ${t} ${l + 6} ${t}Z`;
})();
