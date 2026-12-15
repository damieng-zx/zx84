/**
 * TRS-80 keyboard matrix.
 *
 * The keyboard is memory-mapped at 0x3800-0x3BFF. Address bits A0-A7 each
 * select one row, and a read returns the selected rows ORed together, keys
 * active high (1 = pressed). The ROM relies on the OR to ask "is any key down"
 * with a single read of 0x38FF. Rows, bits 0 → 7 (TRS-80 Technical Reference
 * Handbook, Model I; the same matrix on the Model III):
 *
 *   row 0 (3801): @ A B C D E F G
 *   row 1 (3802): H I J K L M N O
 *   row 2 (3804): P Q R S T U V W
 *   row 3 (3808): X Y Z            (bits 3-7 have no key)
 *   row 4 (3810): 0 1 2 3 4 5 6 7
 *   row 5 (3820): 8 9 : ; , - . /
 *   row 6 (3840): ENTER CLEAR BREAK ↑ ↓ ← → SPACE
 *   row 7 (3880): SHIFT            (both shift keys, on the Model I)
 *
 * Host keys are routed by the character they produce, so a PC user types the
 * TRS-80's own symbols: `"` is SHIFT+2 here, `:` an unshifted key and `*`
 * SHIFT+`:`. While such a key is held the TRS-80's SHIFT follows what the
 * symbol needs, whatever the host's Shift says. Letters, digits and the
 * control keys go by position.
 */

import type { HostKeyEvent } from '@/machines/machine.ts';

/** [row, bit] in the 8 × 8 matrix. */
export type Trs80Cell = readonly [row: number, bit: number];

const SHIFT_CELL: Trs80Cell = [7, 0];
/** BREAK: row 6, bit 2; reading 3840 selects its row. */
const BREAK_CELL: Trs80Cell = [6, 2];
const BREAK_ROW_SELECT = 1 << BREAK_CELL[0];

/** Physical key code → cell, for the keys that are not routed by character. */
const CODE_CELLS: Record<string, Trs80Cell> = {
  KeyA: [0, 1], KeyB: [0, 2], KeyC: [0, 3], KeyD: [0, 4], KeyE: [0, 5], KeyF: [0, 6], KeyG: [0, 7],
  KeyH: [1, 0], KeyI: [1, 1], KeyJ: [1, 2], KeyK: [1, 3], KeyL: [1, 4], KeyM: [1, 5], KeyN: [1, 6], KeyO: [1, 7],
  KeyP: [2, 0], KeyQ: [2, 1], KeyR: [2, 2], KeyS: [2, 3], KeyT: [2, 4], KeyU: [2, 5], KeyV: [2, 6], KeyW: [2, 7],
  KeyX: [3, 0], KeyY: [3, 1], KeyZ: [3, 2],
  Digit0: [4, 0], Digit1: [4, 1], Digit2: [4, 2], Digit3: [4, 3],
  Digit4: [4, 4], Digit5: [4, 5], Digit6: [4, 6], Digit7: [4, 7],
  Digit8: [5, 0], Digit9: [5, 1],
  Enter: [6, 0], NumpadEnter: [6, 0],
  // CLEAR has no PC equivalent; Home is the nearest in spirit.
  Home: [6, 1],
  // BREAK: Escape, or the PC's own Pause/Break key.
  Escape: [6, 2], Pause: [6, 2],
  ArrowUp: [6, 3], ArrowDown: [6, 4], ArrowLeft: [6, 5], ArrowRight: [6, 6],
  // Level II's line editor backspaces with the left arrow.
  Backspace: [6, 5],
  Space: [6, 7],
};

/** A produced character: the cell that types it and whether SHIFT is held. */
export interface Trs80CharKey {
  readonly cell: Trs80Cell;
  readonly shift: boolean;
}

const plain = (row: number, bit: number): Trs80CharKey => ({ cell: [row, bit], shift: false });
const shifted = (row: number, bit: number): Trs80CharKey => ({ cell: [row, bit], shift: true });

/** Printable character → the TRS-80 key that types it. Unshifted letters
 *  type upper case in Level II BASIC, so both cases map to the bare key. */
export const TRS80_CHAR_KEYS: Readonly<Record<string, Trs80CharKey>> = (() => {
  const map: Record<string, Trs80CharKey> = {
    '@': plain(0, 0),
    '0': plain(4, 0), '1': plain(4, 1), '2': plain(4, 2), '3': plain(4, 3),
    '4': plain(4, 4), '5': plain(4, 5), '6': plain(4, 6), '7': plain(4, 7),
    '8': plain(5, 0), '9': plain(5, 1),
    ':': plain(5, 2), ';': plain(5, 3), ',': plain(5, 4), '-': plain(5, 5), '.': plain(5, 6), '/': plain(5, 7),
    '!': shifted(4, 1), '"': shifted(4, 2), '#': shifted(4, 3), '$': shifted(4, 4),
    '%': shifted(4, 5), '&': shifted(4, 6), "'": shifted(4, 7),
    '(': shifted(5, 0), ')': shifted(5, 1),
    '*': shifted(5, 2), '+': shifted(5, 3), '<': shifted(5, 4), '=': shifted(5, 5), '>': shifted(5, 6), '?': shifted(5, 7),
    ' ': plain(6, 7),
    '\n': plain(6, 0), '\r': plain(6, 0),
  };
  for (let i = 0; i < 26; i++) {
    const cell = CODE_CELLS[`Key${String.fromCharCode(65 + i)}`];
    const key = { cell, shift: false };
    map[String.fromCharCode(65 + i)] = key;
    map[String.fromCharCode(97 + i)] = key;
  }
  return map;
})();

/** One host key's contribution, remembered so its release undoes exactly it. */
interface HeldKey {
  readonly cell: Trs80Cell;
  /** true / false: SHIFT forced on / off while held; null: leave it alone. */
  readonly shift: boolean | null;
}

export class Trs80Keyboard {
  /** Rows as the matrix reads them, active high. SHIFT is folded in by `read`. */
  private readonly matrix = new Uint8Array(8);
  /** Press counts per cell (several host keys can hold one cell: Backspace
   *  and ArrowLeft are both ←). */
  private readonly counts = new Uint8Array(64);
  /** What each held host key (or typed character) pressed. */
  private readonly held = new Map<string, HeldKey>();
  /** Host Shift keys down (either side). */
  private hostShift = 0;
  /** Held keys forcing SHIFT on / off. */
  private forceOn = 0;
  private forceOff = 0;
  /** BREAK is down from power-up, until the program reads it (holdPowerUpBreak). */
  private powerUpBreak = false;

  /** The eight rows as the program sees them, SHIFT included. Live values;
   *  callers copy what they keep. */
  get rows(): Uint8Array {
    this.matrix[7] = (this.matrix[7] & ~1) | (this.shiftDown() ? 1 : 0);
    return this.matrix;
  }

  private shiftDown(): boolean {
    if (this.forceOn > 0) return true;
    if (this.forceOff > 0) return false;
    return this.hostShift > 0 || this.counts[SHIFT_CELL[0] * 8 + SHIFT_CELL[1]] > 0;
  }

  /**
   * A read of 0x3800-0x3BFF: the rows whose address bit is set, ORed. Row 7
   * carries SHIFT. No address bit set selects nothing and reads 0.
   */
  read(addr: number): number {
    const select = addr & 0xFF;
    if (select === 0) return 0;
    const rows = this.rows;
    let value = 0;
    for (let row = 0; row < 8; row++) {
      if (select & (1 << row)) value |= rows[row];
    }
    if (this.powerUpBreak && (select & BREAK_ROW_SELECT)) this.releasePowerUpBreak();
    return value;
  }

  /**
   * Hold BREAK through power-up until the program has read its row once:
   * what an owner does to keep a Model I with the Expansion Interface from
   * booting a disk. Level II reads it once, at 068B, and its MEMORY SIZE?
   * prompt follows within a frame, so letting go on that read neither misses
   * the check nor breaks into the prompt.
   */
  holdPowerUpBreak(): void {
    if (this.powerUpBreak) return;
    this.powerUpBreak = true;
    this.setCell(BREAK_CELL[0], BREAK_CELL[1], true);
  }

  /** Let go of a power-up BREAK, if one is still held. */
  releasePowerUpBreak(): void {
    if (!this.powerUpBreak) return;
    this.powerUpBreak = false;
    this.setCell(BREAK_CELL[0], BREAK_CELL[1], false);
  }

  /** Press or release one matrix cell (the on-screen keyboard's path). */
  setCell(row: number, bit: number, down: boolean): void {
    const i = row * 8 + bit;
    if (down) this.counts[i]++;
    else if (this.counts[i] > 0) this.counts[i]--;
    if (this.counts[i] > 0) this.matrix[row] |= 1 << bit;
    else this.matrix[row] &= ~(1 << bit);
  }

  private press(id: string, key: HeldKey): void {
    if (this.held.has(id)) return;          // auto-repeat: already down
    this.held.set(id, key);
    this.setCell(key.cell[0], key.cell[1], true);
    if (key.shift === true) this.forceOn++;
    else if (key.shift === false) this.forceOff++;
  }

  private release(id: string): boolean {
    const key = this.held.get(id);
    if (!key) return false;
    this.held.delete(id);
    this.setCell(key.cell[0], key.cell[1], false);
    if (key.shift === true) this.forceOn--;
    else if (key.shift === false) this.forceOff--;
    return true;
  }

  /** Decode a host key event. Returns true when it was consumed. */
  handleEvent(e: HostKeyEvent, down: boolean): boolean {
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      this.hostShift = Math.max(0, this.hostShift + (down ? 1 : -1));
      return true;
    }
    if (!down) return this.release(e.code);

    // Symbols by the character the host produced; letters keep the host's
    // Shift (it changes nothing on a stock Level II).
    const ch = e.key.length === 1 ? e.key : '';
    const isLetter = /^[A-Za-z]$/.test(ch);
    const mapped = ch !== '' && !isLetter ? TRS80_CHAR_KEYS[ch] : undefined;
    if (mapped) {
      this.press(e.code || ch, { cell: mapped.cell, shift: mapped.shift });
      return true;
    }
    const cell = CODE_CELLS[e.code];
    if (!cell) return false;
    this.press(e.code, { cell, shift: null });
    return true;
  }

  /** Press the key that types `ch` (typed text). False when it has none. */
  charDown(ch: string): boolean {
    const mapped = TRS80_CHAR_KEYS[ch];
    if (!mapped) return false;
    this.press(`char:${ch}`, { cell: mapped.cell, shift: mapped.shift });
    return true;
  }

  charUp(ch: string): void { this.release(`char:${ch}`); }

  /** Any key or SHIFT down — the status-bar keyboard LED. */
  anyPressed(): boolean { return this.held.size > 0 || this.hostShift > 0; }

  reset(): void {
    this.powerUpBreak = false;
    this.matrix.fill(0);
    this.counts.fill(0);
    this.held.clear();
    this.hostShift = 0;
    this.forceOn = 0;
    this.forceOff = 0;
  }
}
