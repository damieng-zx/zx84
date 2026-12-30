/**
 * The two PET keyboards. Both are ten rows of eight on the first PIA: a 74145
 * turns port A's low four bits into one row held low, and port B reads the
 * eight keys on it.
 *
 * The graphics keyboard has a key for every sign (its digits are only on the
 * number pad) and SHIFT gives the graphics character on the front of a key. The
 * business keyboard is a typewriter's, with the digits along the top as well,
 * and SHIFT gives capitals and the usual signs.
 *
 * Which key is where comes from the decode table in each editor ROM. Those go
 * from the last row to the first and from bit 7 to bit 0; here they are the
 * other way up, [row][bit]. The empty places are the ones the table gives
 * nothing for ('nc'), or, on the business keyboard, the codes no key was made
 * for.
 */

import { CbmKeyboard, type CbmChord, type CbmHostKeys } from '@/machines/shared/cbm/keyboard.ts';

const GRAPHICS_MATRIX: readonly (readonly string[])[] = [
  ['!', '#', '%', '&', '(', 'arrow-left', 'home', 'crsr-lr'],
  ['"', '$', '\'', 'backslash', ')', 'nc15', 'crsr-ud', 'del'],
  ['q', 'e', 't', 'u', 'o', 'arrow-up', '7', '9'],
  ['w', 'r', 'y', 'i', 'p', 'nc35', '8', '/'],
  ['a', 'd', 'g', 'j', 'l', 'nc45', '4', '6'],
  ['s', 'f', 'h', 'k', ':', 'nc55', '5', '*'],
  ['z', 'c', 'b', 'm', ';', 'return', '1', '3'],
  ['x', 'v', 'n', ',', '?', 'nc75', '2', '+'],
  ['lshift', '@', ']', 'nc83', '>', 'rshift', '0', '-'],
  ['rvs', '[', 'space', '<', 'stop', 'nc95', '.', '='],
];

const BUSINESS_MATRIX: readonly (readonly string[])[] = [
  ['2', '5', '8', '-', 'pad8', 'crsr-lr', 'nc06', 'nc07'],
  ['1', '4', '7', '0', 'pad7', 'arrow-up', 'nc16', 'pad9'],
  ['esc', 's', 'f', 'h', ']', 'k', ';', 'pad5'],
  ['a', 'd', 'g', 'j', 'return', 'l', '@', 'pad6'],
  ['tab', 'w', 'r', 'y', 'backslash', 'i', 'p', 'del'],
  ['q', 'e', 't', 'u', 'crsr-ud', 'o', '[', 'pad4'],
  ['lshift', 'c', 'b', '.', 'pad-dot', 'nc65', 'rshift', 'pad3'],
  ['z', 'v', 'n', ',', 'pad0', 'nc75', 'repeat', 'pad2'],
  ['rvs', 'x', 'space', 'm', 'home', 'nc85', '/', 'pad1'],
  ['arrow-left', '3', '6', '9', 'stop', ':', 'nc96', 'nc97'],
];

/** Keys with their own names on the host too, on either keyboard. */
const CODES: Readonly<Record<string, CbmChord>> = {
  Enter: { key: 'return' }, NumpadEnter: { key: 'return' },
  Backspace: { key: 'del' }, Delete: { key: 'del' }, Insert: { key: 'del', shift: true },
  Home: { key: 'home' }, End: { key: 'home', shift: true },
  ArrowRight: { key: 'crsr-lr' }, ArrowLeft: { key: 'crsr-lr', shift: true },
  ArrowDown: { key: 'crsr-ud' }, ArrowUp: { key: 'crsr-ud', shift: true },
  Escape: { key: 'stop' }, ControlLeft: { key: 'rvs' }, ControlRight: { key: 'rvs' }, Tab: { key: 'rvs' },
  Backquote: { key: 'arrow-left' },
};

/** Every sign on a key of its own. */
const plain = (signs: string): Record<string, CbmChord> => Object.fromEntries([...signs].map((c) => [c, { key: c }]));
const NAMED: Readonly<Record<string, CbmChord>> = {
  '\\': { key: 'backslash' }, '^': { key: 'arrow-up' }, '_': { key: 'arrow-left' }, ' ': { key: 'space' },
};

const GRAPHICS_KEYS: CbmHostKeys = {
  chars: { ...plain('0123456789!"#$%&\'()+-*/=:;,.<>?@[]'), ...NAMED },
  codes: CODES,
};

/** A shifted business key gives the sign 16 codes away from its own. */
const BUSINESS_SHIFTED: Readonly<Record<string, string>> = {
  '!': '1', '"': '2', '#': '3', '$': '4', '%': '5', '&': '6', '\'': '7', '(': '8', ')': '9',
  '*': ':', '+': ';', '<': ',', '=': '-', '>': '.', '?': '/',
};

const BUSINESS_KEYS: CbmHostKeys = {
  chars: {
    ...plain('0123456789-:;,./@[]'), ...NAMED,
    ...Object.fromEntries(Object.entries(BUSINESS_SHIFTED).map(([sign, key]) => [sign, { key, shift: true }])),
  },
  // The number pad of the host is the PET's.
  codes: { ...CODES, Tab: { key: 'tab' }, PageDown: { key: 'esc' }, AltRight: { key: 'repeat' } },
  shiftedCapitals: true,
};

export class PetKeyboard extends CbmKeyboard {
  constructor(readonly business: boolean) {
    super(business ? BUSINESS_MATRIX : GRAPHICS_MATRIX, {}, business ? BUSINESS_KEYS : GRAPHICS_KEYS);
  }

  /** The keys of row `row` as port B reads them: low where one is down. The
   *  74145 drives nothing for 10 to 15. */
  rowKeys(row: number): number { return this.rowsFor(~(1 << row)); }
}
