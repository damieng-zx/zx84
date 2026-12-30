/**
 * Acorn Electron keyboard: the 14 × 4 matrix and the host-key mapping.
 *
 * Pressed keys are reference-counted per cell, so a SHIFT pressed for a typed
 * `"` and the user's own SHIFT hold the same cell without releasing it early.
 * A host key remembers the cells it pressed, so releasing it undoes exactly
 * that even if the caps-lock state changed in between.
 */

import type { HostKeyEvent } from '@/machines/machine.ts';
import { HostShift } from '@/machines/shared/acorn/host-shift.ts';
import {
  ELK_CHAR_CHORDS, ELK_CODE_KEYS, ELK_FUNCTION_KEYS, ELK_KEYS,
  type ElectronKeyName,
} from './electron-keyboard-matrix.ts';

export const ELECTRON_KEYBOARD_COLUMNS = 14;

const cellIndex = (col: number, row: number): number => col * 4 + (row & 3);
const SHIFT = cellIndex(ELK_KEYS.shift[0], ELK_KEYS.shift[1]);

export class ElectronKeyboard {
  /** How many holds each of the 14×4 cells has. */
  private readonly holds = new Uint8Array(ELECTRON_KEYBOARD_COLUMNS * 4);
  /** Pressed rows per column (bit n = row n), kept in step with `holds`. */
  readonly columns = new Uint8Array(ELECTRON_KEYBOARD_COLUMNS);
  /** Cells each held host key pressed. */
  private readonly held = new Map<string, number[]>();
  private readonly hostShift = new HostShift();

  /** Whether caps lock is on (the ULA's LED), so typed letters get the right case. */
  capsLock = false;

  /** Reads of the matrix this frame, for the KEY activity LED. */
  reads = 0;

  private press(index: number): void {
    this.holds[index]++;
    this.refresh(index);
  }

  private release(index: number): void {
    if (this.holds[index] > 0) this.holds[index]--;
    this.refresh(index);
  }

  /** Bring a cell's bit in `columns` into step with what holds it. */
  private refresh(index: number): void {
    const down = this.holds[index] > 0 || (index === SHIFT && this.hostShift.showing);
    const bit = 1 << (index & 3);
    if (down) this.columns[index >> 2] |= bit; else this.columns[index >> 2] &= ~bit;
  }

  /** Press/release a raw matrix cell — used by the on-screen keyboard. */
  setCell(column: number, row: number, down: boolean): void {
    if (down) this.press(cellIndex(column, row)); else this.release(cellIndex(column, row));
  }

  isPressed(column: number, row: number): boolean {
    return ((this.columns[column] >> (row & 3)) & 1) === 1;
  }

  anyPressed(): boolean {
    for (let i = 0; i < this.columns.length; i++) if (this.columns[i]) return true;
    return false;
  }

  /** The pressed bits of every column whose address line in `addr` is low. */
  read(addr: number): number {
    this.reads++;
    return this.peek(addr);
  }

  /** `read` without counting it as bus activity, for the debugger. */
  peek(addr: number): number {
    let data = 0;
    for (let col = 0; col < ELECTRON_KEYBOARD_COLUMNS; col++) {
      if (((addr >> col) & 1) === 0) data |= this.columns[col];
    }
    return data;
  }

  private cellsFor(event: HostKeyEvent): number[] | null {
    const cell = (name: ElectronKeyName): number => {
      const [c, r] = ELK_KEYS[name];
      return cellIndex(c, r);
    };
    // Printable characters go by the character produced.
    if (event.key.length === 1) {
      const chord = ELK_CHAR_CHORDS[event.key];
      if (chord) {
        const cells = [cell(chord.key)];
        if (chord.shift) cells.push(cell('shift'));
        if (chord.ctrl) cells.push(cell('ctrl'));
        return cells;
      }
      // Letters: the machine's own case comes from caps lock XOR shift.
      if (/^[a-zA-Z]$/.test(event.key)) {
        const lower = event.key.toLowerCase();
        const wantUpper = event.key !== lower;
        const cells = [cell(lower as ElectronKeyName)];
        if (wantUpper !== this.capsLock) cells.push(cell('shift'));
        return cells;
      }
    }
    // Typed characters carry their own shift (above). Other keys (cursors, COPY,
    // DELETE, RETURN, f-keys) take the host's, which is a key of its own unless
    // the host sends only the flag.
    const shifted = event.shift && !this.hostShift.held ? [SHIFT] : [];
    const fn = ELK_FUNCTION_KEYS[event.code];
    if (fn) return [cell(fn), cell('func'), ...shifted];
    const name = ELK_CODE_KEYS[event.code];
    return name ? [cell(name), ...shifted] : null;
  }

  handleEvent(event: HostKeyEvent, down: boolean): boolean {
    if (this.hostShift.handle(event, down)) { this.refresh(SHIFT); return true; }
    const id = event.code || event.key;
    if (down) {
      if (this.held.has(id)) return true;                   // auto-repeat
      const cells = this.cellsFor(event);
      if (!cells) return false;
      this.held.set(id, cells);
      for (const c of cells) this.press(c);
      // A shifted space is still a space, and games read the two together.
      this.hostShift.pressed(id, event.key.length === 1 && event.key !== ' ' && !cells.includes(SHIFT));
    } else {
      const cells = this.held.get(id);
      if (!cells) return false;
      this.held.delete(id);
      for (const c of cells) this.release(c);
      this.hostShift.released(id);
    }
    this.refresh(SHIFT);
    return true;
  }

  reset(): void {
    this.holds.fill(0);
    this.columns.fill(0);
    this.held.clear();
    this.hostShift.reset();
  }
}
