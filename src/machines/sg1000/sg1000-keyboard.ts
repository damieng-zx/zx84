/**
 * SC-3000 keyboard matrix, and the two joysticks of either machine.
 *
 * On the SC-3000 port C bits 0-2 pick one of eight rows; port A returns columns
 * 0-7 and port B bits 0-3 columns 8-11, 0 for a closed switch. Row 7 is the two
 * joysticks. The matrix has no diodes: a closed switch joins its row to its
 * column both ways, so three keys at the corners of a rectangle close the fourth,
 * and a joystick can do it too (Charles MacDonald's hardware notes).
 *
 * The SG-1000 has the joysticks alone, read at the ports the 8255 would answer,
 * and nothing for them to interfere with.
 *
 * RESET, and the consoles' PAUSE, are not in the matrix: they pull the Z80's NMI.
 */

import type { HostKeyEvent } from '@/machines/machine.ts';

export type SgCell = readonly [row: number, column: number];

const JOY_ROW = 7;

/** Columns of row 7 for each player. Joysticks have two buttons, left and right. */
const JOY_COLUMNS: readonly Readonly<Record<string, number>>[] = [
  { up: 0, down: 1, left: 2, right: 3, fire: 4, fire2: 5 },
  { up: 6, down: 7, left: 8, right: 9, fire: 10, fire2: 11 },
];

export const SG_KEYS = {
  engDiers: [0, 4], space: [1, 4], home: [2, 4], del: [3, 4], pi: [3, 5],
  down: [4, 5], left: [5, 5], right: [6, 5], up: [6, 6], enter: [5, 6],
  func: [5, 11], break: [6, 8], graph: [6, 9], ctrl: [6, 10], shift: [6, 11],
} as const satisfies Record<string, SgCell>;

/** Unshifted and shifted character of each printing key. Letters are capitals,
 *  and small with SHIFT. The pi key does nothing without it. */
const LEGENDS: readonly (readonly [SgCell, string, string])[] = [
  [[0, 0], '1', '!'], [[1, 0], '2', '"'], [[2, 0], '3', '#'], [[3, 0], '4', '$'], [[4, 0], '5', '%'],
  [[5, 0], '6', '&'], [[6, 0], '7', "'"], [[0, 8], '8', '('], [[1, 8], '9', ')'], [[2, 8], '0', '0'],
  [[3, 8], '-', '='], [[4, 8], '^', '~'], [[5, 8], '¥', '|'],
  [[0, 1], 'Q', 'q'], [[1, 1], 'W', 'w'], [[2, 1], 'E', 'e'], [[3, 1], 'R', 'r'], [[4, 1], 'T', 't'],
  [[5, 1], 'Y', 'y'], [[6, 1], 'U', 'u'], [[0, 7], 'I', 'i'], [[1, 7], 'O', 'o'], [[2, 7], 'P', 'p'],
  [[3, 7], '@', '`'], [[4, 7], '[', '{'],
  [[0, 2], 'A', 'a'], [[1, 2], 'S', 's'], [[2, 2], 'D', 'd'], [[3, 2], 'F', 'f'], [[4, 2], 'G', 'g'],
  [[5, 2], 'H', 'h'], [[6, 2], 'J', 'j'], [[0, 6], 'K', 'k'], [[1, 6], 'L', 'l'], [[2, 6], ';', '+'],
  [[3, 6], ':', '*'], [[4, 6], ']', '}'],
  [[0, 3], 'Z', 'z'], [[1, 3], 'X', 'x'], [[2, 3], 'C', 'c'], [[3, 3], 'V', 'v'], [[4, 3], 'B', 'b'],
  [[5, 3], 'N', 'n'], [[6, 3], 'M', 'm'], [[0, 5], ',', '<'], [[1, 5], '.', '>'], [[2, 5], '/', '?'],
  [[3, 5], '', 'π'], [[1, 4], ' ', ' '],
];

interface CharKey { readonly cell: SgCell; readonly shift: boolean; }

const CHAR_KEYS: ReadonlyMap<string, CharKey> = (() => {
  const map = new Map<string, CharKey>();
  for (const [cell, plain, shifted] of LEGENDS) {
    if (plain) map.set(plain, { cell, shift: false });
    if (shifted !== plain) map.set(shifted, { cell, shift: true });
  }
  // A PC keyboard has a backslash where this one has the yen sign.
  map.set('\\', { cell: [5, 8], shift: false });
  map.set('£', { cell: [5, 8], shift: false });
  // Its pi has the code of an underscore.
  map.set('_', { cell: [3, 5], shift: true });
  return map;
})();

/** Host keys with no character of their own. `shift` is held with the key. */
const CODE_KEYS: Readonly<Record<string, { cell: SgCell; shift?: boolean }>> = {
  Enter: { cell: SG_KEYS.enter }, NumpadEnter: { cell: SG_KEYS.enter }, Space: { cell: SG_KEYS.space },
  ArrowUp: { cell: SG_KEYS.up }, ArrowDown: { cell: SG_KEYS.down },
  ArrowLeft: { cell: SG_KEYS.left }, ArrowRight: { cell: SG_KEYS.right },
  Home: { cell: SG_KEYS.home }, Backspace: { cell: SG_KEYS.del }, Delete: { cell: SG_KEYS.del },
  Insert: { cell: SG_KEYS.del, shift: true },
  Escape: { cell: SG_KEYS.break }, Tab: { cell: SG_KEYS.func },
  ControlLeft: { cell: SG_KEYS.ctrl }, ControlRight: { cell: SG_KEYS.ctrl },
  AltLeft: { cell: SG_KEYS.graph }, AltRight: { cell: SG_KEYS.graph },
  CapsLock: { cell: SG_KEYS.engDiers },
};

const isLetter = (ch: string): boolean => /^[a-z]$/i.test(ch);

export class Sg1000Keyboard {
  /** Closed switches, one bit a column, before the matrix joins any others. */
  private readonly closed = new Uint16Array(8);
  /** The same as each selected row reads them, phantoms included. */
  private readonly seen = new Uint16Array(8);
  private stale = false;

  /** Host keys down, by what they were pressed as, and the cells they hold. */
  private readonly held = new Map<string, { cell: SgCell; shift: boolean }>();
  /** The host's own Shift key. */
  private hostShift = false;
  /** Cells held by the on-screen keyboard. */
  private readonly screenKeys = new Uint16Array(8);

  /** The closed switches, active high, for the on-screen keyboard to show. */
  get rows(): Uint16Array { return this.closed; }

  // ── What the ports read ──────────────────────────────────────────────────

  /** The twelve columns of `row`, 0 for closed. */
  readRow(row: number): number {
    if (this.stale) this.join();
    return ~this.seen[row & 7] & 0xFFF;
  }

  /** The joysticks alone, as the SG-1000 has them wired. */
  readJoysticks(): number { return ~this.closed[JOY_ROW] & 0xFFF; }

  /** Work out which columns each row reaches through the closed switches. */
  private join(): void {
    this.stale = false;
    for (let row = 0; row < 8; row++) {
      let columns = this.closed[row];
      for (let grown = columns !== 0; grown;) {
        grown = false;
        for (let other = 0; other < 8; other++) {
          const c = this.closed[other];
          if ((c & columns) !== 0 && (c & ~columns) !== 0) { columns |= c; grown = true; }
        }
      }
      this.seen[row] = columns;
    }
  }

  // ── Switches ─────────────────────────────────────────────────────────────

  /** Press or release a key from the on-screen keyboard. */
  setKey(cell: SgCell, pressed: boolean): void {
    const bit = 1 << cell[1];
    if (pressed) this.screenKeys[cell[0]] |= bit;
    else this.screenKeys[cell[0]] &= ~bit;
    this.refresh();
  }

  setJoystick(direction: string, pressed: boolean, player: number): void {
    const column = JOY_COLUMNS[player]?.[direction];
    if (column === undefined) return;
    if (pressed) this.closed[JOY_ROW] |= 1 << column;
    else this.closed[JOY_ROW] &= ~(1 << column);
    this.stale = true;
  }

  /**
   * A host key. The character decides the key and its SHIFT, so a PC's legends
   * work on this machine's different layout. A letter types as the machine would:
   * a capital, or a small letter with Shift.
   */
  handleEvent(event: HostKeyEvent, pressed: boolean): boolean {
    if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
      this.hostShift = pressed;
      this.refresh();
      return true;
    }
    // A key goes up as what it went down as, whatever Shift has done since.
    const id = event.code || event.key;
    if (!pressed) {
      const was = this.held.delete(id);
      if (was) this.refresh();
      return was;
    }
    const letter = isLetter(event.key);
    const char = CHAR_KEYS.get(letter ? event.key.toUpperCase() : event.key);
    const key = char ? { cell: char.cell, shift: letter ? event.shift : char.shift } : CODE_KEYS[event.code];
    if (!key) return false;
    this.held.set(id, { cell: key.cell, shift: key.shift ?? event.shift });
    this.refresh();
    return true;
  }

  /** Whether a character can be typed. */
  canType(char: string): boolean { return CHAR_KEYS.has(isLetter(char) ? char.toUpperCase() : char); }

  private refresh(): void {
    for (let row = 0; row < JOY_ROW; row++) this.closed[row] = this.screenKeys[row];
    let shift = this.held.size === 0 && this.hostShift;
    for (const key of this.held.values()) {
      this.closed[key.cell[0]] |= 1 << key.cell[1];
      shift ||= key.shift;
    }
    if (shift) this.closed[SG_KEYS.shift[0]] |= 1 << SG_KEYS.shift[1];
    this.stale = true;
  }

  /** Let everything go. */
  reset(): void {
    this.held.clear();
    this.hostShift = false;
    this.screenKeys.fill(0);
    this.closed.fill(0);
    this.stale = true;
  }
}
