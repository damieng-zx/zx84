/**
 * The Apple III's two keyboards, on a 40-unit key pitch with 38-unit caps, laid
 * out from photographs of each.
 *
 * Both are 14 1/2 keys wide with a number pad a key's width to the right. The
 * original has its two Apple keys beside ALPHA LOCK and its cursor keys around
 * the right SHIFT; the Plus has the //e's bottom row, and DELETE.
 *
 * A cap's `code` is the DOM key code the keyboard encoder knows its key by, so
 * keys pressed on the host light the matching cap.
 */

import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';

export interface Apple3KeyDef {
  readonly code: string;
  readonly main: string;
  readonly shift?: string;
  readonly region: 'main' | 'word' | 'space' | 'cursor' | 'apple' | 'reset';
  /** One of the original's light caps. */
  readonly light?: boolean;
  /** Other host keys that light this cap. */
  readonly host?: readonly string[];
  readonly box: SceneBox;
}

const PITCH = 40;
const CAP = 38;
const LEFT = 10;
const TOP = 12;

/** A key, how many key widths it spans, and nothing but a gap if `key` is null. */
type Cell = readonly [key: Omit<Apple3KeyDef, 'box'> | null, width: number];

const char = (code: string, main: string, shift?: string): Cell => [{ code, main, shift, region: 'main' }, 1];
const word = (code: string, main: string, width = 1, host?: readonly string[]): Cell =>
  [{ code, main, region: 'word', host }, width];
const light = ([key, width]: Cell): Cell => [key && { ...key, light: true }, width];
const gap = (width: number): Cell => [null, width];
const letters = (row: string): Cell[] => [...row].map((ch) => char(`Key${ch}`, ch));

const DIGITS: readonly Cell[] = [
  char('Digit1', '1', '!'), char('Digit2', '2', '@'), char('Digit3', '3', '#'), char('Digit4', '4', '$'),
  char('Digit5', '5', '%'), char('Digit6', '6', '^'), char('Digit7', '7', '&'), char('Digit8', '8', '*'),
  char('Digit9', '9', '('), char('Digit0', '0', ')'), char('Minus', '-', '_'), char('Equal', '=', '+'),
];
const BRACKETS: readonly Cell[] = [char('BracketLeft', '[', '{'), char('BracketRight', ']', '}')];
const COLONS: readonly Cell[] = [char('Semicolon', ';', ':'), char('Quote', "'", '"')];
const STOPS: readonly Cell[] = [char('Comma', ',', '<'), char('Period', '.', '>'), char('Slash', '/', '?')];
const OPEN: Cell = [{ code: 'AltLeft', main: 'Open Apple', region: 'apple' }, 1];
const SOLID: Cell = [{ code: 'AltRight', main: 'Solid Apple', region: 'apple' }, 1];
const arrow = (code: string, main: string): Cell => [{ code, main, region: 'cursor' }, 1];
const [ARROW_LEFT, ARROW_RIGHT, ARROW_DOWN, ARROW_UP] =
  [arrow('ArrowLeft', '←'), arrow('ArrowRight', '→'), arrow('ArrowDown', '↓'), arrow('ArrowUp', '↑')];
const space = (width: number): Cell => [{ code: 'Space', main: '', region: 'space' }, width];
/** The power lamp's place. */
const LAMP = gap(1);

const pad = (minus: Cell, enter: Cell): readonly (readonly Cell[])[] => {
  const digit = (n: number, width = 1): Cell => [{ code: `Numpad${n}`, main: String(n), region: 'main' }, width];
  return [
    [digit(7), digit(8), digit(9)],
    [digit(4), digit(5), digit(6)],
    [digit(1), digit(2), digit(3)],
    [digit(0, 2), char('NumpadDecimal', '.')],
    [minus, enter],
  ];
};

function place(rows: readonly (readonly Cell[])[], left: number): Apple3KeyDef[] {
  return rows.flatMap((row, r) => {
    let x = left;
    return row.flatMap(([key, width]) => {
      const box = { x, y: TOP + r * PITCH, width: width * PITCH - (PITCH - CAP), height: CAP };
      x += width * PITCH;
      return key ? [{ ...key, box }] : [];
    });
  });
}

const MAIN_WIDTH = 14.5;
const PAD_LEFT = LEFT + (MAIN_WIDTH + 1) * PITCH;

export const APPLE3_SCENE = { width: PAD_LEFT + 3 * PITCH + LEFT - (PITCH - CAP), height: TOP * 2 + 5 * PITCH - (PITCH - CAP) } as const;

const reset = (main: string): Apple3KeyDef =>
  ({ code: 'reset', main, region: 'reset', box: { x: APPLE3_SCENE.width - LEFT - 48, y: -22, width: 48, height: 16 } });

export const APPLE3_CAPS: readonly Apple3KeyDef[] = [
  reset('RESET'),
  ...place([
    [word('Escape', 'ESCAPE'), ...DIGITS, [{ code: 'Backslash', main: '\\', shift: '|', region: 'main' }, 1.5]],
    [word('Tab', 'TAB', 1.5), ...letters('QWERTYUIOP'), ...BRACKETS, char('Backquote', '`', '~')],
    [word('ControlLeft', 'CONTROL', 1.75, ['ControlRight']), ...letters('ASDFGHJKL'), ...COLONS, word('Enter', 'RETURN', 1.75)],
    [word('ShiftLeft', 'SHIFT', 2.25), ...letters('ZXCVBNM'), ...STOPS, word('ShiftRight', 'SHIFT', 1.25), light(ARROW_UP)],
    [light(word('CapsLock', 'ALPHA\nLOCK')), light(OPEN), light(SOLID), LAMP, space(6.5), gap(1),
      light(ARROW_LEFT), light(ARROW_RIGHT), light(ARROW_DOWN)],
  ], LEFT),
  ...place(pad(char('NumpadSubtract', '-'), word('NumpadEnter', 'ENTER', 2)), PAD_LEFT),
];

export const APPLE3_PLUS_CAPS: readonly Apple3KeyDef[] = [
  reset('Reset'),
  ...place([
    [word('Escape', 'Escape'), ...DIGITS, word('Delete', 'Delete', 1.5)],
    [word('Tab', 'Tab', 1.5), ...letters('QWERTYUIOP'), ...BRACKETS, char('Backslash', '\\', '|')],
    [word('ControlLeft', 'Control', 1.75, ['ControlRight']), ...letters('ASDFGHJKL'), ...COLONS, word('Enter', 'Return', 1.75)],
    [word('ShiftLeft', 'Shift', 2.25), ...letters('ZXCVBNM'), ...STOPS, word('ShiftRight', 'Shift', 2.25)],
    [word('CapsLock', 'Alpha\nLock'), char('Backquote', '`', '~'), LAMP, OPEN, space(5.5), SOLID,
      ARROW_LEFT, ARROW_RIGHT, ARROW_DOWN, ARROW_UP],
  ], LEFT),
  ...place(pad(char('NumpadSubtract', '-'), word('NumpadEnter', 'Enter', 2)), PAD_LEFT),
];

/** The power lamp: a pale lens in the bottom row. */
export const APPLE3_LAMP: SceneBox = { x: LEFT + 3 * PITCH + 3, y: TOP + 4 * PITCH + 3, width: 32, height: 32 };
export const APPLE3_PLUS_LAMP: SceneBox = { ...APPLE3_LAMP, x: LEFT + 2 * PITCH + 3 };
