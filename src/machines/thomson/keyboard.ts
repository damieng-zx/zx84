/**
 * The Thomson keyboard: 58 contacts in an 8 by 8 matrix, AZERTY. The TO7/70 has
 * the MO5's matrix without its BASIC key.
 *
 * The caps carry other symbols than a PC's keys do, so a host key is matched by
 * the character it types and the machine presses its own key for it, with or
 * without SHIFT. Accents are typed as they are on the machine: ACC, the accent's
 * key, then the letter. SHIFT with the space bar turns small letters on and off.
 */

import type { HostKeyEvent } from '@/machines/machine.ts';

export type Cell = readonly [row: number, col: number];
interface CharKey { readonly cell: Cell; readonly shift: boolean }

/** The matrix by row and column, each key by its unshifted character or name. */
export const MO5_MATRIX: readonly (readonly (string | null)[])[] = [
  ['SHIFT', 'BASIC', null, null, null, null, null, null],
  ['w', 'UP', 'c', 'CLEAR', 'ENTER', 'CTRL', 'ACC', 'STOP'],
  ['x', 'LEFT', 'v', 'q', '*', 'a', '+', '1'],
  [' ', 'DOWN', 'b', 's', '/', 'z', '-', '2'],
  ['@', 'RIGHT', 'm', 'd', 'p', 'e', '0', '3'],
  ['.', 'HOME', 'l', 'f', 'o', 'r', '9', '4'],
  [',', 'INS', 'k', 'g', 'i', 't', '8', '5'],
  ['n', 'DEL', 'j', 'h', 'u', 'y', '7', '6'],
];

/** The upper symbol on each key that has two. */
const SHIFTED: Readonly<Record<string, string>> = {
  '*': ':', '+': ';', '/': '?', '-': '=', '@': '↑', '.': '>', ',': '<',
  '1': '!', '2': '"', '3': '#', '4': '$', '5': '%',
  '6': '&', '7': "'", '8': '(', '9': ')',
};

/** Where a key is in the matrix, by its unshifted character or its name. */
export function keyCell(name: string): Cell {
  for (let row = 0; row < 8; row++) {
    const col = MO5_MATRIX[row].indexOf(name);
    if (col >= 0) return [row, col];
  }
  throw new Error(`No MO5 key ${name}`);
}

function characterKeys(): Record<string, CharKey> {
  const map: Record<string, CharKey> = {};
  for (const row of MO5_MATRIX) {
    for (const name of row) {
      if (name === null || name.length > 1) continue;
      const cell = keyCell(name);
      map[name] = { cell, shift: false };
      if (/[a-z]/.test(name)) map[name.toUpperCase()] = { cell, shift: true };
      else if (SHIFTED[name] !== undefined) map[SHIFTED[name]] = { cell, shift: true };
    }
  }
  // The arrow is the machine's exponent sign.
  map['^'] = map['↑'];
  map['\n'] = { cell: keyCell('ENTER'), shift: false };
  map.ACC = { cell: keyCell('ACC'), shift: false };
  return map;
}

const CHARACTERS = characterKeys();

/** The letters ACC and one more key type. */
const AFTER_ACC: Readonly<Record<string, string>> = { 'é': '6', 'è': '7', 'ù': '8', 'ç': '9', 'à': '0' };

/** Host keys that type no character, by their place on the PC keyboard. */
const PHYSICAL: Readonly<Record<string, Cell>> = {
  Enter: keyCell('ENTER'), NumpadEnter: keyCell('ENTER'),
  ArrowUp: keyCell('UP'), ArrowDown: keyCell('DOWN'),
  ArrowLeft: keyCell('LEFT'), ArrowRight: keyCell('RIGHT'),
  Backspace: keyCell('LEFT'), Delete: keyCell('DEL'), Insert: keyCell('INS'),
  Home: keyCell('HOME'), End: keyCell('CLEAR'),
  ControlLeft: keyCell('CTRL'), ControlRight: keyCell('CTRL'),
  AltLeft: keyCell('BASIC'), Tab: keyCell('ACC'), Escape: keyCell('STOP'),
};

const SHIFT: Cell = keyCell('SHIFT');
const BASIC: Cell = keyCell('BASIC');
/** For a column: all eight. */
const WHOLE_ROW = 8;

export class ThomsonKeyboard {
  /** Pressed contacts, a byte per row (bit = column). */
  private readonly rows = new Uint8Array(8);
  private readonly shown = new Uint8Array(8);
  private hostShift = false;
  /** SHIFT as the character key held down last needs it. */
  private forced: { readonly cell: Cell; readonly shift: boolean } | null = null;
  /** The key each host key pressed: its character may change before it is let
   *  go, when SHIFT is released first. */
  private readonly held = new Map<string, Cell>();
  /** The contacts the machine has selected: a cell on the MO5, or a row. */
  private selected = -1;
  /** The key `pressChar` pressed last, and whether the machine has selected it
   *  since it was pressed or let go. */
  private typed: Cell | null = null;
  private seen = false;

  /** The machine selects a contact, or a whole row. */
  private select(row: number, col: number): void {
    const now = row << 4 | col;
    if (now === this.selected) return;
    this.selected = now;
    const { typed } = this;
    if (typed && row === typed[0] && (col === WHOLE_ROW || col === typed[1])) this.seen = true;
  }

  /** Whether the machine has looked at the typed key as it now is. */
  get typedSeen(): boolean { return this.seen; }

  setCell(row: number, col: number, down: boolean): void {
    if (row < 0 || row > 7 || col < 0 || col > 7) return;
    if (!this.basicKey && row === BASIC[0] && col === BASIC[1]) return;
    if (down) this.rows[row] |= 1 << col;
    else this.rows[row] &= ~(1 << col);
  }

  /** The machine reads one contact: whether it is closed. */
  isPressed(row: number, col: number): boolean {
    this.select(row, col);
    return this.closed(row, col);
  }

  /** Every closed contact, a byte per row, to show on the on-screen keyboard.
   *  The machine is not looking, so this does not count as a scan. */
  get contacts(): Uint8Array {
    for (let row = 0; row < 8; row++) {
      let bits = 0;
      for (let col = 0; col < 8; col++) if (this.closed(row, col)) bits |= 1 << col;
      this.shown[row] = bits;
    }
    return this.shown;
  }

  private closed(row: number, col: number): boolean {
    if (row === SHIFT[0] && col === SHIFT[1]) {
      if (this.forced) return this.forced.shift;
      if (this.hostShift) return true;
    }
    return (this.rows[row] & (1 << col)) !== 0;
  }

  /** `basicKey`: the MO5's yellow key, which the TO7/70 does not have. */
  constructor(private readonly basicKey: boolean) {}

  /** The machine reads a whole row: a bit for each contact that is closed. */
  row(row: number): number {
    this.select(row, WHOLE_ROW);
    let bits = 0;
    for (let col = 0; col < 8; col++) if (this.closed(row, col)) bits |= 1 << col;
    return bits;
  }

  /** The keys that type `ch`, one after another, for `pressChar`: none where
   *  the machine cannot type it. */
  static keysFor(ch: string): string[] {
    const accented = AFTER_ACC[ch];
    if (accented !== undefined) return ['ACC', accented];
    return CHARACTERS[ch] !== undefined ? [ch] : [];
  }

  /** Press one key that `keysFor` gave, with the SHIFT it needs. `releaseAll`
   *  lets it go. */
  pressChar(ch: string): boolean {
    const key = CHARACTERS[ch];
    if (!key) return false;
    this.setCell(key.cell[0], key.cell[1], true);
    this.forced = key;
    this.typed = key.cell;
    this.seen = false;
    return true;
  }

  /** Put a host key on the matrix; true when the machine has a key for it. */
  handleEvent(event: HostKeyEvent, down: boolean): boolean {
    if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
      this.hostShift = down;
      return true;
    }
    this.hostShift = event.shift;
    // Text typed by a tool has no code: its character names it.
    const id = event.code || event.key;

    if (!down) {
      const cell = this.held.get(id);
      if (!cell) return false;
      this.held.delete(id);
      // Two host keys can share a contact (Backspace and the left arrow).
      if (![...this.held.values()].includes(cell)) this.setCell(cell[0], cell[1], false);
      if (this.forced?.cell === cell) this.forced = null;
      return true;
    }

    const named = PHYSICAL[event.code];
    const typed = named ? undefined : this.characterKey(event);
    const cell = named ?? typed?.cell;
    if (!cell) return false;
    this.held.set(id, cell);
    this.setCell(cell[0], cell[1], true);
    if (typed) this.forced = typed;
    return true;
  }

  /** The key for a host character. With CTRL held a letter goes in without
   *  SHIFT: CTRL+C is the C key whatever Caps Lock says. */
  private characterKey(event: HostKeyEvent): CharKey | undefined {
    if (event.ctrl && /^[A-Za-z]$/.test(event.key)) return CHARACTERS[event.key.toLowerCase()];
    if (event.key === ' ') return { cell: CHARACTERS[' '].cell, shift: event.shift };
    return CHARACTERS[event.key];
  }

  releaseAll(): void {
    this.rows.fill(0);
    this.held.clear();
    this.hostShift = false;
    this.forced = null;
    this.seen = false;
  }
}
