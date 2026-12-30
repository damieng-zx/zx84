/**
 * BBC Micro keyboard matrix access.
 *
 * Printable characters are routed by the character the host produces
 * (`event.key`) via {@link BBC_CHAR_KEYS}, so the BBC's own shifted symbols
 * type correctly. Everything else (letters, Enter, Backspace, arrows, control)
 * is routed by physical position (`event.code`). SHIFT is the (0,0) cell, held by
 * the on-screen keyboard, by a character that needs it or by the host's own SHIFT.
 * A host key remembers what it pressed, so releasing it undoes exactly that.
 *
 * The on-screen keyboard drives cells directly via `setCell` and lights its caps
 * from `columns`.
 */

import type { HostKeyEvent } from '@/machines/machine.ts';
import { HostShift } from '@/machines/shared/acorn/host-shift.ts';
import { BBC_CHAR_KEYS, BBC_KEYPAD_MATRIX, BBC_KEY_MATRIX } from './bbc-keyboard-matrix.ts';

/** Columns the keyboard circuit can select (PA0-PA3); keys sit on the first ten,
 *  and the Master's keypad on the next three. */
export const BBC_KEYBOARD_COLUMNS = 16;

/** What a host key presses. `typed`: it stands for a character, which brings its
 *  own shift; other keys take the host's. */
interface HostKeyPress { readonly cell: readonly [number, number]; readonly shift: boolean; readonly typed: boolean }

export class BbcKeyboard {
  /** Pressed rows per column (bit n = row n), without the option links. */
  readonly columns = new Uint8Array(BBC_KEYBOARD_COLUMNS);

  /** Fitted keyboard option links (row 0, columns 2-9; bit 0 = column 2). The
   *  MOS reads these at power-on into the *FX255 startup byte, inverted and
   *  bit-reversed (column 9 = bit 0). None fitted gives &FF — Mode 7, and
   *  SHIFT+BREAK auto-boots the disc — the standard Model B configuration.
   *  (0x1F would read as &07: a plain BREAK boots, SHIFT+BREAK doesn't.) */
  links = 0x00;

  /** SHIFT as set through `setCell`. */
  private cellShift = false;
  private readonly hostShift = new HostShift();
  /** What each held host key pressed. */
  private readonly held = new Map<string, HostKeyPress>();

  /** Reads of the matrix by the program this frame, for the KEY activity LED. */
  reads = 0;

  /** `keypad`: the Masters' numeric keypad is fitted. Without it the host's
   *  keypad types on the main keys. `charKeys`: which key makes each character. */
  constructor(private readonly keypad = false, private readonly charKeys = BBC_CHAR_KEYS) {}

  /** Press/release a raw matrix cell — used by the on-screen keyboard. */
  setCell(column: number, row: number, down: boolean): void {
    if (column === 0 && row === 0) { this.cellShift = down; this.refreshShift(); return; }
    if (down) this.columns[column] |= 1 << row; else this.columns[column] &= ~(1 << row);
  }

  private refreshShift(): void {
    let down = this.cellShift || this.hostShift.showing;
    for (const key of this.held.values()) if (key.shift) down = true;
    if (down) this.columns[0] |= 1; else this.columns[0] &= ~1;
  }

  private pressFor(event: HostKeyEvent): HostKeyPress | null {
    // A host that sends no SHIFT key of its own still flags the keys it shifts.
    const flagged = event.shift && !this.hostShift.held;
    const pad = this.keypad ? BBC_KEYPAD_MATRIX[event.code] : undefined;
    if (pad) return { cell: pad, shift: flagged, typed: false };
    const mapped = event.key.length === 1 ? this.charKeys[event.key] : undefined;
    if (mapped) return { cell: BBC_KEY_MATRIX[mapped.code], shift: mapped.shift, typed: true };
    // A bare character with no code (a host that types by character, e.g. a
    // paste or the debugger's `type`): letters are positional, upper case
    // taking SHIFT. Everything else needs its BBC chord above.
    if (event.code === '') {
      const cell = /^[A-Za-z]$/.test(event.key) ? BBC_KEY_MATRIX['Key' + event.key.toUpperCase()] : undefined;
      return cell ? { cell, shift: event.key === event.key.toUpperCase(), typed: true } : null;
    }
    const cell = BBC_KEY_MATRIX[event.code];
    return cell ? { cell, shift: flagged, typed: false } : null;
  }

  handleEvent(event: HostKeyEvent, down: boolean): boolean {
    if (this.hostShift.handle(event, down)) { this.refreshShift(); return true; }
    const id = event.code || event.key;
    const held = this.held.get(id);
    if (down) {
      if (held) return true;
      const key = this.pressFor(event);
      if (!key) return false;
      this.held.set(id, key);
      this.setCell(key.cell[0], key.cell[1], true);
      // A shifted space is still a space, and games read the two together.
      this.hostShift.pressed(id, key.typed && !key.shift && event.key !== ' ');
    } else {
      if (!held) return false;
      this.held.delete(id);
      this.setCell(held.cell[0], held.cell[1], false);
      this.hostShift.released(id);
    }
    this.refreshShift();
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

  reset(): void {
    this.columns.fill(0);
    this.cellShift = false;
    this.hostShift.reset();
    this.held.clear();
  }
}
