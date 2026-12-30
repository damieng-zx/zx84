/**
 * Osborne 1 keyboard: a bare 8 × 8 matrix at 2201-2280 (sheet 8).
 *
 * Address bits A0-A7 each drive a row through an inverter, so several set at
 * once combine their rows; the columns are pulled up and a pressed key reads 0.
 * The ROM reads 22FF to ask whether any key is down. It also does the
 * debouncing, the repeat and the translation, so the symbols below are its
 * tables (08E7 on in ROM 1.44). Rows, D0 to D7:
 *
 *   0  ESC TAB CTRL -  SHIFT RETURN ' [
 *   1  1 2 3 4 5 6 7 8
 *   2  Q W E R T Y U I
 *   3  A S D F G H J K
 *   4  Z X C V B N M ,
 *   5  ↑ ← 0 SPACE . P O 9
 *   6  → ↓ - / ; \ L =
 *   7  -  -  -  ALPHA LOCK
 *
 * The number pad is wired in parallel with the main keys. ALPHA LOCK is a switch
 * that stays down until it is pushed again.
 *
 * Host keys are routed by the character they produce, so a PC user types the
 * symbol on their own keycap. While such a key is held, SHIFT and CTRL follow
 * what the symbol needs. Five symbols have no key and are typed with CTRL: { and
 * } on the comma and full stop, ~ on the slash and ` on the equals sign, with
 * DEL as CTRL+SHIFT+slash. With the host's Ctrl held, keys go by position.
 */

import type { HostKeyEvent } from '@/machines/machine.ts';

/** [row, bit] in the matrix. */
export type OsborneCell = readonly [row: number, bit: number];

const CTRL: OsborneCell = [0, 2];
const SHIFT: OsborneCell = [0, 4];
export const ALPHA_LOCK: OsborneCell = [7, 3];

/** The matrix by row, D0 first, for the keys whose unshifted symbol is one
 *  character; '\0' stands for the rest. */
const LEGENDS = [
  '\x1B\t\0\0\0\r\'[', '12345678', 'QWERTYUI', 'ASDFGHJK', 'ZXCVBNM,', '\0\x000 .PO9', '\0\0-/;\\L=',
] as const;

/** Physical key code → cell, for keys that type no character of their own. */
const CODE_CELLS: Record<string, OsborneCell> = {
  Escape: [0, 0], Tab: [0, 1], ControlLeft: CTRL, ControlRight: CTRL,
  Enter: [0, 5], NumpadEnter: [0, 5],
  ArrowUp: [5, 0], ArrowLeft: [5, 1], ArrowRight: [6, 0], ArrowDown: [6, 1],
  // The left arrow types CTRL-H, which is how CP/M rubs out.
  Backspace: [5, 1],
  // A PC with CTRL held may report the control character, so these go by code.
  Quote: [0, 6], BracketLeft: [0, 7], Comma: [4, 7], Period: [5, 4], Minus: [6, 2], Slash: [6, 3],
  Semicolon: [6, 4], Backslash: [6, 5], Equal: [6, 7], Space: [5, 3],
};

/** A character: the cell that types it, and the modifiers held with it. */
export interface OsborneCharKey { readonly cell: OsborneCell; readonly shift: boolean; readonly ctrl: boolean }

/** Character → the key that types it. */
export const OSBORNE_CHAR_KEYS: Readonly<Record<string, OsborneCharKey>> = (() => {
  const map: Record<string, OsborneCharKey> = {};
  const cellOf: Record<string, OsborneCell> = {};
  LEGENDS.forEach((legend, row) => [...legend].forEach((ch, bit) => {
    if (ch === '\0') return;
    const cell: OsborneCell = [row, bit];
    cellOf[ch] = cell;
    if (/[A-Z]/.test(ch)) {
      map[ch.toLowerCase()] = { cell, shift: false, ctrl: false };
      map[ch] = { cell, shift: true, ctrl: false };
      CODE_CELLS[`Key${ch}`] = cell;
    } else {
      map[ch] = { cell, shift: false, ctrl: false };
      if (/[0-9]/.test(ch)) CODE_CELLS[`Digit${ch}`] = cell;
    }
  }));
  map['\n'] = map['\r'];
  const add = (typed: string, keys: string, shift: boolean, ctrl: boolean): void => {
    [...typed].forEach((ch, i) => { map[ch] = { cell: cellOf[keys[i]], shift, ctrl }; });
  };
  add('!@#$%^&*()', '1234567890', true, false);
  add('"]<_>?:|+', '\'[,-./;\\=', true, false);
  add('{}~`', ',./=', false, true);
  add('\x7F', '/', true, true);
  return map;
})();

/** One held host key. Null modifiers leave SHIFT and CTRL as the host has them. */
interface HeldKey { readonly cell: OsborneCell; readonly shift: boolean | null; readonly ctrl: boolean | null }

export class OsborneKeyboard {
  /** Press counts by cell: several host keys can hold one. */
  private readonly counts = new Uint8Array(64);
  private readonly held = new Map<string, HeldKey>();
  /** Host Shift keys down, either side. */
  private readonly hostShift = new Set<string>();
  /** ALPHA LOCK is down. A switch, so letting go of the keys, or a reset, leaves it. */
  alphaLock = false;
  /** The rows as {@link rows} last worked them out. */
  private readonly matrix = new Uint8Array(8);

  /** The rows, active high. A live view; callers copy what they keep. */
  get rows(): Uint8Array {
    this.matrix.fill(0);
    for (let i = 0; i < 64; i++) if (this.counts[i] > 0) this.matrix[i >> 3] |= 1 << (i & 7);
    let shift: boolean | null = null, ctrl: boolean | null = null;
    for (const key of this.held.values()) { shift = key.shift ?? shift; ctrl = key.ctrl ?? ctrl; }
    const set = (cell: OsborneCell, on: boolean): void => {
      if (on) this.matrix[cell[0]] |= 1 << cell[1]; else this.matrix[cell[0]] &= ~(1 << cell[1]);
    };
    if (shift !== null) set(SHIFT, shift);
    else if (this.hostShift.size > 0) set(SHIFT, true);
    if (ctrl !== null) set(CTRL, ctrl);
    if (this.alphaLock) set(ALPHA_LOCK, true);
    return this.matrix;
  }

  /** A read of the matrix with address bits A7-A0 in `select`. */
  read(select: number): number {
    const rows = this.rows;
    let down = 0;
    for (let row = 0; row < 8; row++) if (select & (1 << row)) down |= rows[row];
    return ~down & 0xFF;
  }

  /** Press or release one cell. */
  setCell(row: number, bit: number, down: boolean): void {
    const i = row * 8 + bit;
    if (down) this.counts[i]++;
    else if (this.counts[i] > 0) this.counts[i]--;
  }

  private press(id: string, key: HeldKey): void {
    if (this.held.has(id)) return;          // the host's auto-repeat
    this.held.set(id, key);
    this.setCell(key.cell[0], key.cell[1], true);
  }

  private release(id: string): boolean {
    const key = this.held.get(id);
    if (!key) return false;
    this.held.delete(id);
    this.setCell(key.cell[0], key.cell[1], false);
    return true;
  }

  /** Decode a host key event. Returns true when it was consumed. */
  handleEvent(e: HostKeyEvent, down: boolean): boolean {
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      if (down) this.hostShift.add(e.code); else this.hostShift.delete(e.code);
      return true;
    }
    if (!down) return this.release(e.code);
    // AltGr arrives as Ctrl+Alt, and types a symbol rather than a control key.
    const byPosition = e.ctrl && !e.alt;
    const typed = !byPosition && e.key.length === 1 ? OSBORNE_CHAR_KEYS[e.key] : undefined;
    if (typed) { this.press(e.code || e.key, typed); return true; }
    const cell = CODE_CELLS[e.code];
    if (!cell) return false;
    this.press(e.code, { cell, shift: null, ctrl: null });
    return true;
  }

  /** Press the key that types `ch` (typed text). False when it has none. */
  charDown(ch: string): boolean {
    const typed = OSBORNE_CHAR_KEYS[ch];
    if (!typed) return false;
    this.press(`char:${ch}`, typed);
    return true;
  }

  charUp(ch: string): void { this.release(`char:${ch}`); }

  /** Any key down: the status-bar keyboard LED. */
  anyPressed(): boolean { return this.held.size > 0 || this.hostShift.size > 0; }

  reset(): void {
    this.counts.fill(0);
    this.held.clear();
    this.hostShift.clear();
  }
}
