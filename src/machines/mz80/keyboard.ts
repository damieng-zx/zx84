/**
 * MZ-80K keyboard matrix: ten rows of eight keys, 0 = pressed.
 *
 * The rows are the SP-1002 monitor's own key table (0AC9), which holds eight
 * unshifted display codes and eight shifted ones for each row, bit 0 first:
 *
 *   row 0  1! 3# 5% 7' 9) -+   and two graphics keys
 *   row 1  2" 4$ 6& 8( 0       and three graphics keys
 *   row 2  Q< E← T] U@ O: =*   and two graphics keys
 *   row 3  W> R[ Y\ I? P^      and three graphics keys
 *   row 4  A D G J L £         and two graphics keys
 *   row 5  S F H K ;           and three graphics keys
 *   row 6  Z C B M . SML/CAP   and two graphics keys
 *   row 7  X V N , /           and three graphics keys
 *   row 8  SHIFT  DEL/INST  -  →/←  CR  SHIFT  and two graphics keys
 *   row 9  HOME/CLR  SPACE  ↓/↑  BREAK  -  and three graphics keys
 *
 * SHIFT with a letter types a graphic. Small letters are a mode: SHIFT+SML/CAP
 * turns it on, and SML/CAP alone goes back to capitals.
 *
 * Host keys are routed by the character they produce, so a PC's `"` is SHIFT+2
 * here and its `?` SHIFT+I. While such a key is held the machine's SHIFT
 * follows what the symbol needs, whatever the host's says. Letters go by
 * position, with the host's Shift, so the graphics can be reached.
 *
 * A typist has SHIFT down before the symbol, and the monitor counts on it: it
 * strobes row 8 before the keys, once a scan. A host symbol brings its SHIFT
 * with it, so its key stays up until row 8 has been read, or until its own row
 * has been read once by a program that never looks at SHIFT.
 */

import type { HostKeyEvent } from '@/machines/machine.ts';

export const MZ80_KEY_ROWS = 10;

/** [row, bit] in the matrix. */
export type Mz80Cell = readonly [row: number, bit: number];

/** A key and whether the machine's SHIFT is held with it; null leaves SHIFT to
 *  the host's. */
export interface Mz80Key {
  readonly cell: Mz80Cell;
  readonly shift: boolean | null;
}

const LEFT_SHIFT: Mz80Cell = [8, 0];
const RIGHT_SHIFT: Mz80Cell = [8, 5];

/** The characters typed by bits 0 up of each row, unshifted then shifted; a
 *  space is a key that types none of the PC's characters that way. */
const ROW_CHARS: readonly (readonly [plain: string, shifted: string])[] = [
  ['13579-', '!#%\')+'],
  ['24680', '"$&( '],
  ['QETUO=', '< ]@:*'],
  ['WRYIP', '>[\\?^'],
  ['ADGJL£', '      '],
  ['SFHK;', '     '],
  ['ZCBM.', '     '],
  ['XVN,/', '     '],
];

/** Printable character → the key that types it. Both cases of a letter are the
 *  bare key: which one appears depends on SML/CAP. */
export const MZ80_CHAR_KEYS: Readonly<Record<string, Mz80Key>> = (() => {
  const map: Record<string, Mz80Key> = {
    ' ': { cell: [9, 1], shift: false },
    '\n': { cell: [8, 4], shift: false },
    '\r': { cell: [8, 4], shift: false },
  };
  ROW_CHARS.forEach(([plain, shifted], row) => {
    [...plain].forEach((ch, bit) => {
      map[ch] = { cell: [row, bit], shift: false };
      map[ch.toLowerCase()] = map[ch];
    });
    [...shifted].forEach((ch, bit) => {
      if (ch !== ' ') map[ch] = { cell: [row, bit], shift: true };
    });
  });
  return map;
})();

/** Host key codes that are not routed by character. */
const CODE_KEYS: Readonly<Record<string, Mz80Key>> = (() => {
  const map: Record<string, Mz80Key> = {
    Enter: { cell: [8, 4], shift: null }, NumpadEnter: { cell: [8, 4], shift: null },
    Space: { cell: [9, 1], shift: null },
    Backspace: { cell: [8, 1], shift: false }, Delete: { cell: [8, 1], shift: false },
    Insert: { cell: [8, 1], shift: true },
    // HOME alone; with the host's Shift it is CLR.
    Home: { cell: [9, 0], shift: null },
    ArrowRight: { cell: [8, 3], shift: false }, ArrowLeft: { cell: [8, 3], shift: true },
    ArrowDown: { cell: [9, 2], shift: false }, ArrowUp: { cell: [9, 2], shift: true },
    // BREAK works with the host's Shift: BASIC stops on SHIFT+BREAK.
    Escape: { cell: [9, 3], shift: null }, Pause: { cell: [9, 3], shift: null },
    CapsLock: { cell: [6, 5], shift: null },
  };
  for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    map[`Key${letter}`] = { cell: MZ80_CHAR_KEYS[letter].cell, shift: null };
  }
  return map;
})();

export class Mz80Keyboard {
  /** Press counts per cell: several host keys can hold one cell. */
  private readonly counts = new Uint8Array(MZ80_KEY_ROWS * 8);
  /** What each held host key (or typed character) pressed. */
  private readonly held = new Map<string, Mz80Key>();
  private readonly hostShifts = new Set<string>();
  /** Held keys forcing SHIFT on and off. */
  private forceOn = 0;
  private forceOff = 0;
  /** Keys, by row, whose SHIFT the program has not had a chance to see. */
  private readonly fresh = new Uint8Array(MZ80_KEY_ROWS);

  private shiftForced(): boolean | null {
    return this.forceOn > 0 ? true : this.forceOff > 0 ? false : null;
  }

  /** Port B with `row` strobed, 0 = pressed. Rows past the last read 0xFF. */
  read(row: number): number {
    const value = this.peek(row);
    if (row === LEFT_SHIFT[0]) this.fresh.fill(0);
    else if (row < MZ80_KEY_ROWS) this.fresh[row] = 0;
    return value;
  }

  /** What {@link read} would return, without the program having read it. */
  peek(row: number): number {
    if (row >= MZ80_KEY_ROWS) return 0xFF;
    let down = 0;
    for (let bit = 0; bit < 8; bit++) if (this.counts[row * 8 + bit] > 0) down |= 1 << bit;
    if (row === LEFT_SHIFT[0]) {
      const forced = this.shiftForced();
      const both = (1 << LEFT_SHIFT[1]) | (1 << RIGHT_SHIFT[1]);
      if (forced === false) down &= ~both;
      else if (forced === true && (down & both) === 0) down |= 1 << LEFT_SHIFT[1];
    } else down &= ~this.fresh[row];
    return ~down & 0xFF;
  }

  /** Press or release one matrix cell. */
  setCell(row: number, bit: number, down: boolean): void {
    const i = row * 8 + bit;
    if (down) this.counts[i]++;
    else if (this.counts[i] > 0) this.counts[i]--;
  }

  private press(id: string, key: Mz80Key): void {
    if (this.held.has(id)) return; // auto-repeat: already down
    this.held.set(id, key);
    const [row, bit] = key.cell;
    if (key.shift !== null && this.counts[row * 8 + bit] === 0) this.fresh[row] |= 1 << bit;
    this.setCell(row, bit, true);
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
      if (down === this.hostShifts.has(e.code)) return true;
      if (down) this.hostShifts.add(e.code); else this.hostShifts.delete(e.code);
      const cell = e.code === 'ShiftLeft' ? LEFT_SHIFT : RIGHT_SHIFT;
      this.setCell(cell[0], cell[1], down);
      return true;
    }
    if (!down) return this.release(e.code || e.key);
    // Letters with a key code go by position; symbols, and characters a host
    // types without a key, by what they are.
    const byCode = CODE_KEYS[e.code];
    const key = byCode ?? (e.key.length === 1 ? MZ80_CHAR_KEYS[e.key] : undefined);
    if (!key) return false;
    this.press(e.code || e.key, key);
    return true;
  }

  /** Press the key that types `ch` (typed text). False when it has none. */
  charDown(ch: string): boolean {
    const key = MZ80_CHAR_KEYS[ch];
    if (!key) return false;
    this.press(`char:${ch}`, key);
    return true;
  }

  charUp(ch: string): void { this.release(`char:${ch}`); }

  /** Any key down, for the status-bar LED. */
  anyPressed(): boolean { return this.held.size > 0 || this.hostShifts.size > 0; }

  reset(): void {
    this.counts.fill(0);
    this.held.clear();
    this.hostShifts.clear();
    this.forceOn = this.forceOff = 0;
    this.fresh.fill(0);
  }
}
