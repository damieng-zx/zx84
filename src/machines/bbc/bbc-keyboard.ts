/**
 * BBC Micro keyboard matrix access.
 *
 * Printable characters are routed by the character the host produces
 * (`event.key`) via {@link BBC_CHAR_KEYS}, so the BBC's own shifted symbols
 * type correctly. Everything else (letters, Enter, Backspace, arrows, control)
 * is routed by physical position (`event.code`). SHIFT is just the (0,0) cell.
 *
 * The on-screen keyboard drives cells directly via `setCell` and lights its caps
 * from `columns`.
 */

import type { HostKeyEvent } from '@/machines/machine.ts';
import { BBC_CHAR_KEYS, BBC_KEYPAD_MATRIX, BBC_KEY_MATRIX } from './bbc-keyboard-matrix.ts';

/** Columns the keyboard circuit can select (PA0-PA3); keys sit on the first ten,
 *  and the Master's keypad on the next three. */
export const BBC_KEYBOARD_COLUMNS = 16;

export class BbcKeyboard {
  /** Pressed rows per column (bit n = row n), without the option links. */
  readonly columns = new Uint8Array(BBC_KEYBOARD_COLUMNS);

  /** Fitted keyboard option links (row 0, columns 2-9; bit 0 = column 2). The
   *  MOS reads these at power-on into the *FX255 startup byte, inverted and
   *  bit-reversed (column 9 = bit 0). None fitted gives &FF — Mode 7, and
   *  SHIFT+BREAK auto-boots the disc — the standard Model B configuration.
   *  (0x1F would read as &07: a plain BREAK boots, SHIFT+BREAK doesn't.) */
  links = 0x00;

  /** Reads of the matrix by the program this frame, for the KEY activity LED. */
  reads = 0;

  /** `keypad`: the Masters' numeric keypad is fitted. Without it the host's
   *  keypad types on the main keys. `charKeys`: which key makes each character. */
  constructor(private readonly keypad = false, private readonly charKeys = BBC_CHAR_KEYS) {}

  /** Press/release a raw matrix cell — used by the on-screen keyboard. */
  setCell(column: number, row: number, down: boolean): void {
    if (down) this.columns[column] |= 1 << row; else this.columns[column] &= ~(1 << row);
  }

  handleEvent(event: HostKeyEvent, down: boolean): boolean {
    const pad = this.keypad ? BBC_KEYPAD_MATRIX[event.code] : undefined;
    if (pad) { this.setCell(pad[0], pad[1], down); return true; }
    const mapped = event.key.length === 1 ? this.charKeys[event.key] : undefined;
    if (mapped) {
      const cell = BBC_KEY_MATRIX[mapped.code];
      if (cell) this.setCell(cell[0], cell[1], down);
      if (mapped.shift) this.setCell(0, 0, down);
      return true;
    }
    // A bare character with no code (a host that types by character, e.g. a
    // paste or the debugger's `type`): letters are positional, upper case
    // taking SHIFT. Everything else needs its BBC chord above.
    if (event.code === '' && event.key.length === 1) {
      const upper = event.key.toUpperCase();
      if (upper >= 'A' && upper <= 'Z') {
        const cell = BBC_KEY_MATRIX['Key' + upper];
        if (!cell) return false;
        this.setCell(cell[0], cell[1], down);
        if (event.key === upper) this.setCell(0, 0, down);   // capital: SHIFT
        return true;
      }
      return false;
    }
    if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') return false;
    const cell = BBC_KEY_MATRIX[event.code];
    if (!cell) return false;
    this.setCell(cell[0], cell[1], down);
    return true;
  }

  /** Whether a physical/on-screen cell is held (ignores the option links). */
  isPressed(column: number, row: number): boolean {
    return ((this.columns[column] >> row) & 1) === 1;
  }

  /** True when a pressed key sits at (column, row), including fitted links. */
  isDown(column: number, row: number): boolean {
    if (row === 0 && column >= 2 && column <= 9) {
      return ((this.links >> (column - 2)) & 1) === 1;
    }
    return this.isPressed(column, row);
  }

  /** True when any key in `column` is pressed. The keyboard hardware asserts
   *  CA2 on this (not on the selected cell's row), which is what gates the
   *  MOS's column-by-column scan. */
  anyInColumn(column: number): boolean {
    if (column >= 2 && column <= 9 && ((this.links >> (column - 2)) & 1) === 1) return true;
    return this.columns[column] !== 0;
  }

  anyPressed(): boolean { return this.columns.some((rows) => rows !== 0); }

  reset(): void { this.columns.fill(0); }
}
