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

import type { HostKeyEvent } from '@/machines/machine.ts';

/** [row (PA bit), column (PB bit)]. */
export type CocoCell = readonly [number, number];

export const COCO_SHIFT: CocoCell = [6, 7];
export const COCO_ENTER: CocoCell = [6, 0];
export const COCO_CLEAR: CocoCell = [6, 1];
export const COCO_BREAK: CocoCell = [6, 2];

/** The CoCo 3's four extra keys, from the host's Alt, Ctrl, F1 and F2. */
export const COCO3_KEY_MATRIX: Record<string, CocoCell> = {
  AltLeft: [6, 3], AltRight: [6, 3],
  ControlLeft: [6, 4], ControlRight: [6, 4],
  F1: [6, 5], F2: [6, 6],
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

export class CocoKeyboard {
  /** Pressed rows per column: bit r of `cols[c]` is row r. */
  private readonly cols = new Uint8Array(8);
  /** The host's own Shift key. */
  private hostShift = false;
  /** A held character key's SHIFT requirement, overriding the host's. */
  private forcedShift: boolean | null = null;
  /** The cell the forced shift belongs to. */
  private forcedCell: CocoCell | null = null;
  /** Keys this board adds to the matrix (the CoCo 3's). */
  private readonly extra: Record<string, CocoCell> = {};

  /** Wire more host keys into the matrix. */
  addKeys(keys: Record<string, CocoCell>): void { Object.assign(this.extra, keys); }

  setCell(row: number, col: number, down: boolean): void {
    if (row < 0 || row > 6 || col < 0 || col > 7) return;
    if (down) this.cols[col] |= 1 << row;
    else this.cols[col] &= ~(1 << row);
  }

  /** The cells as the ROM sees them, a byte per column (bit r is row r),
   *  for the on-screen keyboard's mirror: SHIFT as `colRows` resolves it. */
  get pressedColumns(): ArrayLike<number> {
    for (let c = 0; c < 8; c++) this.merged[c] = this.colRows(c);
    return this.merged;
  }
  private readonly merged = new Uint8Array(8);

  isPressed(row: number, col: number): boolean {
    return (this.cols[col] & (1 << row)) !== 0;
  }

  private get shiftDown(): boolean {
    return this.forcedShift ?? this.hostShift;
  }

  /** The rows (PA0-PA6, active low) seen while the columns sit at `pb`
   *  (pin levels; a low bit is a strobed column). PA7 is not the keyboard's
   *  and reads high here. */
  rowsFor(pb: number): number {
    let low = 0;
    for (let c = 0; c < 8; c++) {
      if ((pb & (1 << c)) === 0) low |= this.colRows(c);
    }
    return ~low & 0xFF;
  }

  /** The columns (PB0-PB7, active low) seen while the rows sit at `pa`. */
  columnsFor(pa: number): number {
    let low = 0;
    for (let c = 0; c < 8; c++) {
      if ((this.colRows(c) & ~pa & 0x7F) !== 0) low |= 1 << c;
    }
    return ~low & 0xFF;
  }

  /** A column's pressed rows. SHIFT is down when a held host character key
   *  needs it, up when that key needs it up, and otherwise down while the
   *  host's Shift or the SHIFT cell itself (the on-screen cap) is held. */
  private colRows(c: number): number {
    let rows = this.cols[c];
    if (c !== COCO_SHIFT[1]) return rows;
    const bit = 1 << COCO_SHIFT[0];
    if (this.forcedShift === true) rows |= bit;
    else if (this.forcedShift === false) rows &= ~bit;
    else if (this.hostShift) rows |= bit;
    return rows;
  }

  /** Press the key that types `ch`, with the SHIFT state it needs. The
   *  caller releases it (`releaseAll`). */
  pressChar(ch: string): boolean {
    const mapped = COCO_CHAR_KEYS[ch] ?? COCO_CHAR_KEYS[ch.toUpperCase()];
    if (!mapped) return false;
    this.setCell(mapped.cell[0], mapped.cell[1], true);
    this.forcedShift = mapped.shift;
    this.forcedCell = mapped.cell;
    return true;
  }

  /** Decode a host key into the matrix; true when consumed. */
  handleEvent(event: HostKeyEvent, down: boolean): boolean {
    if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
      this.hostShift = down;
      return true;
    }
    this.hostShift = event.shift;

    const added = this.extra[event.code];
    if (added) {
      this.setCell(added[0], added[1], down);
      return true;
    }
    const named = COCO_KEY_MATRIX[event.code];
    if (named && !/^Key[A-Z]$/.test(event.code)) {
      this.setCell(named[0], named[1], down);
      return true;
    }
    if (event.key.length === 1 && !/^[A-Za-z]$/.test(event.key)) {
      const mapped = COCO_CHAR_KEYS[event.key];
      if (mapped) {
        this.setCell(mapped.cell[0], mapped.cell[1], down);
        if (down) {
          this.forcedShift = mapped.shift;
          this.forcedCell = mapped.cell;
        } else if (this.forcedCell !== null
          && this.forcedCell[0] === mapped.cell[0] && this.forcedCell[1] === mapped.cell[1]) {
          this.forcedShift = null;
          this.forcedCell = null;
        }
        return true;
      }
    }
    if (named) {
      this.setCell(named[0], named[1], down);
      return true;
    }
    return false;
  }

  anyPressed(): boolean {
    return this.cols.some((c) => c !== 0) || this.shiftDown;
  }

  releaseAll(): void {
    this.cols.fill(0);
    this.hostShift = false;
    this.forcedShift = null;
    this.forcedCell = null;
  }
}
