/**
 * The keys of both machines, in key pitches, measured from photographs on
 * Wikimedia Commons: the MO5 from "Thomson MO5-IMG 1732" and "Thomson
 * MO5-CnAM 437370-IMG 5380", the TO7/70 from "Thomson TO7 (CNAM-IMG 0580)".
 */

import { keyCell, type Cell } from '../../keyboard.ts';

export interface ThomsonKeyDef {
  readonly cell: Cell;
  readonly main: string;
  /** What SHIFT types, at the top right or above. */
  readonly shift?: string;
  /** The word the MO5's BASIC key types. */
  readonly basic?: string;
  /** The letter ACC and this key type, on the TO7/70's cap or above the MO5's. */
  readonly accent?: string;
  readonly x: number;
  readonly row: number;
  readonly span: number;
  readonly look: 'letter' | 'digit' | 'pair' | 'corner' | 'word' | 'arrow' | 'shift' | 'enter' | 'basic' | 'space';
  /** The TO7/70's grey keys. */
  readonly grey?: boolean;
}

type Extra = Partial<Omit<ThomsonKeyDef, 'cell' | 'main' | 'x' | 'row' | 'look'>>;

const key = (
  name: string, main: string, x: number, row: number, look: ThomsonKeyDef['look'], extra: Extra = {},
): ThomsonKeyDef => ({ cell: keyCell(name), main, x, row, look, span: 1, ...extra });

/** Letters side by side; `words` are the MO5's. */
const letters = (x: number, row: number, names: string, words: readonly string[] = []): ThomsonKeyDef[] =>
  [...names].map((ch, i) => key(ch.toLowerCase(), ch, x + i, row, 'letter', { basic: words[i] }));

const SHIFTED = '!"#$%&\'()`';
const ACCENTED: Readonly<Record<string, string>> = { 6: 'é', 7: 'è', 8: 'ù', 9: 'ç', 0: 'à' };

const digits = (words: readonly string[] = []): ThomsonKeyDef[] =>
  [...'1234567890'].map((ch, i) => key(ch, ch === '0' ? 'Ø' : ch, 1 + i, 0, 'digit', {
    shift: SHIFTED[i], accent: ACCENTED[ch], basic: words[i],
  }));

export const MO5_COLUMNS = 15.5;
export const MO5_CAPS: readonly ThomsonKeyDef[] = [
  key('STOP', 'STOP', 0, 0, 'word', { basic: 'INSTR' }),
  ...digits(['GR$', 'LEFT$', 'MID$', 'RIGHT$', 'INPUT', 'INPEN', 'PTRIG', 'STICK', 'STRIG', 'READ']),
  key('-', '-', 11, 0, 'digit', { shift: '=', basic: 'DATA' }),
  key('+', '+', 12, 0, 'digit', { shift: ';', basic: 'RESTORE' }),
  key('ACC', 'ACC', 13, 0, 'word', { basic: 'INKEY$' }),
  key('UP', '↑', 14, 0, 'arrow', { basic: 'CONT' }),

  key('CTRL', 'CNT', 0, 1, 'word'),
  ...letters(1.5, 1, 'AZERTYUIOP', ['ATTRB', 'LOCATE', 'ELSE', 'RUN', 'TO', 'STEP', 'DIM', 'IF', 'ON', 'PSET']),
  key('/', '/', 11.5, 1, 'digit', { shift: '?', basic: 'PRINT' }),
  key('*', '*', 12.5, 1, 'digit', { shift: ':', basic: 'PLAY' }),
  key('LEFT', '←', 13.5, 1, 'arrow', { basic: 'TRON' }),
  key('RIGHT', '→', 14.5, 1, 'arrow', { basic: 'TROFF' }),

  key('CLEAR', 'RAZ', 0, 2, 'word', { basic: 'CLS' }),
  key('HOME', '↰', 1, 2, 'arrow', { basic: 'MERGE' }),
  ...letters(2, 2, 'QSDFGHJKLM', ['RETURN', 'SCREEN', 'DELETE', 'FOR', 'GO', 'SUB', 'THEN', 'RND', 'LIST', 'MOTOR']),
  key('ENTER', 'ENTRÉE', 12, 2, 'enter', { span: 1.5 }),
  key('DOWN', '↓', 14, 2, 'arrow', { basic: 'SKIPF' }),

  key('SHIFT', '', 0, 3, 'shift', { span: 2 }),
  ...letters(2.5, 3, 'WXCVBN', ['FRE', 'EXEC', 'CONSOLE', 'LINE', 'BOX', 'NEXT']),
  key(',', ',', 8.5, 3, 'digit', { shift: '<', basic: 'CLEAR' }),
  key('.', '.', 9.5, 3, 'digit', { shift: '>', basic: 'PEEK' }),
  key('@', '@', 10.5, 3, 'digit', { shift: '^', basic: 'POKE' }),
  key('BASIC', 'BASIC', 11.5, 3, 'basic', { span: 2 }),
  key('INS', 'INS', 13.5, 3, 'word', { basic: 'LOAD' }),
  key('DEL', 'EFF', 14.5, 3, 'word', { basic: 'SAVE' }),

  key(' ', '', 5, 4, 'space', { span: 4 }),
];

const grey: Extra = { grey: true };

export const TO770_COLUMNS = 16;
export const TO770_CAPS: readonly ThomsonKeyDef[] = [
  key('STOP', 'STOP', 0, 0, 'corner'),
  ...digits(),
  key('-', '-', 11, 0, 'digit', { shift: '=' }),
  key('+', '+', 12, 0, 'digit', { shift: ';' }),
  key('ACC', '', 13, 0, 'digit', { accent: 'ACC' }),
  key('UP', '↑', 14.5, 0, 'arrow', grey),

  key('CTRL', 'CNT', 0, 1, 'corner', { span: 1.5 }),
  ...letters(1.5, 1, 'AZERTYUIOP'),
  key('/', '/', 11.5, 1, 'pair', { shift: '?' }),
  key('HOME', '↰', 12.5, 1, 'arrow', { span: 1.5 }),
  key('LEFT', '←', 14, 1, 'arrow', grey),
  key('RIGHT', '→', 15, 1, 'arrow', grey),

  key('CLEAR', 'R.A.Z.', 0, 2, 'corner', { span: 1.75 }),
  ...letters(1.75, 2, 'QSDFGHJKLM'),
  key('ENTER', 'ENTREE', 11.75, 2, 'enter', { span: 2.25 }),
  key('DOWN', '↓', 14.5, 2, 'arrow', grey),

  key('SHIFT', '▲', 0, 3, 'shift', { span: 2.25 }),
  ...letters(2.25, 3, 'WXCVBN'),
  key(',', ',', 8.25, 3, 'pair', { shift: '<' }),
  key('.', '.', 9.25, 3, 'pair', { shift: '>' }),
  key('@', '@', 10.25, 3, 'pair', { shift: '^' }),
  key('*', '*', 11.25, 3, 'pair', { shift: ':' }),
  key('SHIFT', '▲', 12.25, 3, 'shift', { span: 1.75 }),
  key('INS', 'INS', 14, 3, 'word', grey),
  key('DEL', 'EFF', 15, 3, 'word', grey),

  key(' ', '', 3.25, 4, 'space', { span: 8 }),
];

/** The up and down keys are two wide, with only the middle raised. */
export const TO770_WINGS = [{ x: 14, row: 0 }, { x: 14, row: 2 }] as const;
