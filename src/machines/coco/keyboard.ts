/**
 * TRS-80 Color Computer keyboard matrix.
 *
 * Seven rows on PIA 0 PA0-PA6 (inputs, active low) and eight columns on PIA 0
 * PB0-PB7 (outputs): the ROM strobes one column low at a time and reads which
 * rows it pulls low. Layout, checked against Color BASIC 1.2's own scan
 * routine ($A1C1: key code = row * 8 + column) and its translation table:
 *
 *         PB0    PB1    PB2    PB3  PB4  PB5  PB6  PB7
 *   PA0   @      A      B      C    D    E    F    G
 *   PA1   H      I      J      K    L    M    N    O
 *   PA2   P      Q      R      S    T    U    V    W
 *   PA3   X      Y      Z      up   down left right space
 *   PA4   0      1      2      3    4    5    6    7
 *   PA5   8      9      :      ;    ,    -    .    /
 *   PA6   ENTER  CLEAR  BREAK  ALT  CTRL F1   F2   SHIFT
 *
 * ALT, CTRL, F1 and F2 are the CoCo 3's (Lomont's matrix); a CoCo 1/2 has no
 * key there, so they are wired only on the CoCo 3 (`addKeys`).
 *
 * A key joins its row line to its column line, so the matrix conducts both
 * ways: `rowsFor` answers the usual scan (columns driven, rows read) and
 * `columnsFor` the reverse some games use (rows driven, columns read).
 *
 * Printable characters from the host are routed by the character produced
 * (`event.key`), with the CoCo's own SHIFT state for that character, so a PC
 * user types CoCo symbols where their own keyboard puts them; letters and the
 * editing keys go by physical position (`event.code`).
 */

import { SamKeyboard } from '@/machines/shared/sam/keyboard.ts';

/** [row (PA bit), column (PB bit)]. */
export type CocoCell = readonly [number, number];

export const COCO_SHIFT: CocoCell = [6, 7];
export const COCO_ENTER: CocoCell = [6, 0];
export const COCO_CLEAR: CocoCell = [6, 1];
export const COCO_BREAK: CocoCell = [6, 2];

/** The CoCo 3's four extra keys. */
export const COCO3_ALT: CocoCell = [6, 3];
export const COCO3_CTRL: CocoCell = [6, 4];
export const COCO3_F1: CocoCell = [6, 5];
export const COCO3_F2: CocoCell = [6, 6];

/** Those keys, from the host's Alt, Ctrl, F1 and F2. */
export const COCO3_KEY_MATRIX: Record<string, CocoCell> = {
  AltLeft: COCO3_ALT, AltRight: COCO3_ALT,
  ControlLeft: COCO3_CTRL, ControlRight: COCO3_CTRL,
  F1: COCO3_F1, F2: COCO3_F2,
};

/** Physical host keys (`event.code`) onto the matrix. */
export const COCO_KEY_MATRIX: Record<string, CocoCell> = {
  KeyA: [0, 1], KeyB: [0, 2], KeyC: [0, 3], KeyD: [0, 4], KeyE: [0, 5], KeyF: [0, 6], KeyG: [0, 7],
  KeyH: [1, 0], KeyI: [1, 1], KeyJ: [1, 2], KeyK: [1, 3], KeyL: [1, 4], KeyM: [1, 5], KeyN: [1, 6], KeyO: [1, 7],
  KeyP: [2, 0], KeyQ: [2, 1], KeyR: [2, 2], KeyS: [2, 3], KeyT: [2, 4], KeyU: [2, 5], KeyV: [2, 6], KeyW: [2, 7],
  KeyX: [3, 0], KeyY: [3, 1], KeyZ: [3, 2],
  ArrowUp: [3, 3], ArrowDown: [3, 4], ArrowLeft: [3, 5], ArrowRight: [3, 6], Space: [3, 7],
  // The left arrow is the CoCo's backspace.
  Backspace: [3, 5],
  Enter: COCO_ENTER, NumpadEnter: COCO_ENTER,
  Home: COCO_CLEAR,
  Escape: COCO_BREAK, Pause: COCO_BREAK,
};

/** A produced character's key cell and the SHIFT state it needs. */
export interface CocoCharKey {
  readonly cell: CocoCell;
  readonly shift: boolean;
}

const key = (row: number, col: number, shift = false): CocoCharKey => ({ cell: [row, col], shift });

/** Every character the CoCo keyboard types, from the ROM's table. Letters
 *  type unshifted: Color BASIC starts with its upper-case lock on. */
export const COCO_CHAR_KEYS: Record<string, CocoCharKey> = {
  '@': key(0, 0),
  '0': key(4, 0), '1': key(4, 1), '2': key(4, 2), '3': key(4, 3),
  '4': key(4, 4), '5': key(4, 5), '6': key(4, 6), '7': key(4, 7),
  '8': key(5, 0), '9': key(5, 1), ':': key(5, 2), ';': key(5, 3),
  ',': key(5, 4), '-': key(5, 5), '.': key(5, 6), '/': key(5, 7),
  '!': key(4, 1, true), '"': key(4, 2, true), '#': key(4, 3, true), '$': key(4, 4, true),
  '%': key(4, 5, true), '&': key(4, 6, true), "'": key(4, 7, true), '(': key(5, 0, true),
  ')': key(5, 1, true), '*': key(5, 2, true), '+': key(5, 3, true), '<': key(5, 4, true),
  '=': key(5, 5, true), '>': key(5, 6, true), '?': key(5, 7, true),
  // The arrow keys' shifted codes are the bracket characters.
  '^': key(3, 3), '_': key(3, 3, true), '[': key(3, 4, true), ']': key(3, 6, true),
  '\\': key(6, 1, true),
  ' ': key(3, 7),
};
for (const [i, ch] of [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].entries()) {
  const code = i + 1;
  COCO_CHAR_KEYS[ch] = key(code >> 3, code & 7);
}

export class CocoKeyboard extends SamKeyboard {
  constructor() { super(COCO_KEY_MATRIX, COCO_CHAR_KEYS); }
}
