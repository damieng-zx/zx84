/**
 * Oric keyboard matrix.
 *
 * A passive 8x8 matrix with no encoder. The ROM drives a row (0-7) out of VIA
 * port B bits 0-2 into a demultiplexer, drives a column mask out of the PSG's
 * port A (negative logic — one bit clear selects a column), and reads VIA port
 * B bit 3, where a 1 means the key at that intersection is pressed. An
 * interrupt every hundredth of a second runs the scan, three jiffies in four.
 *
 * The ROM turns a cell into a character with two tables, which is where the
 * layout below comes from. The Atmos adds one key to the Oric-1: Funct, at row
 * 5, column 4.
 */

import type { HostKeyEvent } from '@/machines/machine.ts';

/** [row, column] in the Oric's 8x8 matrix. `row` is VIA PB0-PB2, `column` is
 *  the PSG port A bit the ROM clears to select it. */
export type OricCell = readonly [number, number];

export interface OricKeyDef {
  readonly cell: OricCell;
  /** Unshifted symbol, or null for a key with no character of its own. */
  readonly plain: string | null;
  /** Shifted symbol, or null when SHIFT does nothing to it. */
  readonly shifted: string | null;
}

/**
 * What each key types: BASIC 1.1's tables at $FF78 and, with SHIFT, $FFB8 (whose
 * letters have bit 7 set, dropped here). There is a string for each column, and
 * a character for each row in it. The control codes are the keys that send one,
 * and a 0 is a cell the ROM has no character for.
 */
const TYPED = [
  '7jmk uy8', 'nt69,ihl', '5rb;.og0', 'vf4-\x0bpe/',
  '\0\0\0\0\0\0\0\0', '1\x1bz\0\x08\x7fa\r', 'xq2\\\n]s\0', '3dc\'\t[w=',
] as const;
const TYPED_WITH_SHIFT = [
  '&JMK UY*', 'NT^(<IHL', '%RB:>OG)', 'VF$_\x0bPE?',
  '\0\0\0\0\0\0\0\0', '!\x1bZ\0\x08\x7fA\r', 'XQ@|\n}S\0', '#DC"\t{W+',
] as const;

/** The keys with no character, all in column 4. The ROM reports them at $0209 as
 *  $A0 + row: $A2 CTRL, $A4 and $A7 the two SHIFTs, $A5 Funct. */
const MODIFIERS: readonly (readonly [number, string])[] = [
  [2, 'ControlLeft'], [4, 'ShiftLeft'], [5, 'AltLeft'], [7, 'ShiftRight'],
];

/** The browser's code for the PC key that stands in for each of the Oric's,
 *  by what the Oric's types. Letters and digits follow a rule. */
const HOST_CODES: Readonly<Record<string, string>> = {
  ' ': 'Space', ',': 'Comma', '.': 'Period', '/': 'Slash', ';': 'Semicolon', "'": 'Quote',
  '-': 'Minus', '=': 'Equal', '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash',
  '\x08': 'ArrowLeft', '\t': 'ArrowRight', '\n': 'ArrowDown', '\x0b': 'ArrowUp',
  '\r': 'Enter', '\x1b': 'Escape', '\x7f': 'Backspace',
};

function hostCode(typed: string): string {
  if (/[a-z]/.test(typed)) return `Key${typed.toUpperCase()}`;
  if (/[0-9]/.test(typed)) return `Digit${typed}`;
  return HOST_CODES[typed];
}

/** The symbol a character code prints: none for a control code, and the Oric's
 *  character set has a pound sign at $5F. */
function symbol(typed: string): string | null {
  if (typed < ' ' || typed === '\x7f') return null;
  return typed === '_' ? '\u00a3' : typed;
}

/** Every wired key. `hostCode` is the browser key code that presses it. */
export const ORIC_KEYS: readonly (OricKeyDef & { readonly hostCode: string })[] = [
  ...TYPED.flatMap((rows, column) => Array.from(rows, (typed, row) => ({
    hostCode: hostCode(typed),
    cell: [row, column] as const,
    plain: symbol(typed),
    shifted: symbol(TYPED_WITH_SHIFT[column][row]),
  })).filter(key => key.hostCode !== undefined)),
  ...MODIFIERS.map(([row, code]) => ({ hostCode: code, cell: [row, 4] as const, plain: null, shifted: null })),
];

/** host key code -> matrix cell. */
export const ORIC_KEY_CELLS: Record<string, OricCell> = {
  ...Object.fromEntries(ORIC_KEYS.map(k => [k.hostCode, k.cell])),
  ControlRight: [2, 4],     // the Oric has only the one CTRL
};

/** Printable character -> the key that types it and whether SHIFT is needed.
 *  Routing by the produced character lets a PC user type the Oric's own shifted
 *  symbols (which are not a PC keyboard's) without relearning the layout. */
export const ORIC_CHAR_KEYS: Record<string, { cell: OricCell; shift: boolean }> = buildCharKeys();

function buildCharKeys(): Record<string, { cell: OricCell; shift: boolean }> {
  const out: Record<string, { cell: OricCell; shift: boolean }> = {};
  for (const key of ORIC_KEYS) {
    if (key.plain !== null && out[key.plain] === undefined && !/[A-Z]/.test(key.plain)) {
      out[key.plain] = { cell: key.cell, shift: false };
    }
    if (key.shifted !== null && out[key.shifted] === undefined && !/[A-Z]/.test(key.shifted)) {
      out[key.shifted] = { cell: key.cell, shift: true };
    }
  }
  return out;
}

const cellKey = (row: number, col: number): number => row * 8 + col;

export class OricKeyboard {
  /** Pressed matrix cells, keyed row*8+column. */
  private readonly cells = new Set<number>();
  /** SHIFT is a matrix cell of its own (row 4 column 4, and row 7 column 4) and
   *  also the modifier that produces the upper symbols; both are tracked. */
  shiftHeld = false;
  ctrlHeld = false;

  /** Press/release a raw matrix cell (the on-screen keyboard's path). */
  setCell(row: number, col: number, down: boolean): void {
    const key = cellKey(row, col);
    if (down) this.cells.add(key); else this.cells.delete(key);
  }

  isPressed(row: number, col: number): boolean {
    return this.cells.has(cellKey(row, col));
  }

  /** Press the key that types `ch`, with SHIFT when the symbol needs it. The
   *  caller releases it (`releaseAll`) after the ROM has read it. */
  pressChar(ch: string): boolean {
    const mapped = ORIC_CHAR_KEYS[ch];
    if (mapped) {
      if (mapped.shift) this.pressShift(true);
      this.setCell(mapped.cell[0], mapped.cell[1], true);
      return true;
    }
    // A letter: by face, with SHIFT for the capital.
    const lower = ch.toLowerCase();
    if (/^[a-z]$/.test(lower)) {
      const key = ORIC_KEYS.find(k => k.plain === lower);
      if (key) {
        if (ch !== lower) this.pressShift(true);
        this.setCell(key.cell[0], key.cell[1], true);
        return true;
      }
    }
    return false;
  }

  /**
   * Hold or release SHIFT as the matrix itself, which is where the ROM reads it.
   *
   * SHIFT is not a modifier the machine infers: it is two ordinary matrix keys
   * (row 4 column 4 and row 7 column 4) that the scan finds like any other, and
   * the ROM then uses the result to translate the character it found. Setting
   * only an emulator-side flag leaves the ROM convinced nothing is shifted,
   * which is how `"` used to arrive as `'` and `*` as `8`.
   */
  pressShift(down: boolean): void {
    this.shiftHeld = down;
    this.setCell(4, 4, down);
    this.setCell(7, 4, down);
  }

  /** Decode a host key event into the matrix. Returns true when consumed. */
  handleEvent(event: HostKeyEvent, down: boolean): boolean {
    if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
      this.pressShift(down);
      return true;
    }
    if (event.code === 'ControlLeft' || event.code === 'ControlRight') {
      this.ctrlHeld = down;
      const cell = ORIC_KEY_CELLS[event.code];
      if (cell) this.setCell(cell[0], cell[1], down);
      return true;
    }
    // The host's own modifier state drives SHIFT, which is a matrix cell: a
    // user holding Shift gets the Oric's shifted symbols, exactly as on the
    // real keyboard.
    this.pressShift(event.shift);
    this.ctrlHeld = event.ctrl;

    // Printable characters route by what they produce: the Oric's shifted
    // symbols live on different keys from a PC's.
    if (event.key.length === 1) {
      const mapped = ORIC_CHAR_KEYS[event.key];
      if (mapped) {
        // The needed symbol's own shift is asserted whatever the host reports,
        // so a shifted character always arrives as itself.
        if (mapped.shift) this.pressShift(true);
        this.setCell(mapped.cell[0], mapped.cell[1], down);
        return true;
      }
      const lower = event.key.toLowerCase();
      if (/^[a-z]$/.test(lower)) {
        const key = ORIC_KEYS.find(k => k.plain === lower);
        if (key) {
          if (event.key !== lower) this.pressShift(true);
          this.setCell(key.cell[0], key.cell[1], down);
          return true;
        }
      }
    }

    const cell = ORIC_KEY_CELLS[event.code];
    if (!cell) return false;
    this.setCell(cell[0], cell[1], down);
    return true;
  }

  /**
   * The sense line (VIA port B bit 3) for the row the VIA has selected and the
   * column mask the PSG's port A holds. **1 means a key is pressed.**
   *
   * The polarity is the one thing that is easy to get backwards, so it is
   * pinned by three independent sources: the hardware reference ("reading the
   * result in PB3: a 1 means the key is pressed"), Oricutron writing `0x08` to
   * PB3 when it finds a match, and the ROM itself — `$F578` reads port B and
   * `$F57B` does `AND #$08 / BNE` to take its key-found branch.
   *
   * The PSG's port A selects a column by *clearing* its bit, so the selected
   * column joins a pressed key in the selected row to the sense line. The ROM
   * clears one bit at a time, so in practice one column is selected per read;
   * an "any key on this row" scan clears several.
   */
  sense(row: number, columnMask: number): boolean {
    if (row >= 8) return false;
    for (let col = 0; col < 8; col++) {
      if ((columnMask & (1 << col)) !== 0) continue;
      if (this.cells.has(cellKey(row, col))) return true;
    }
    return false;
  }

  anyPressed(): boolean { return this.cells.size > 0; }

  /**
   * The live matrix as eight row bytes, active **high**: bit `col` is set when
   * that cell is pressed. This is the shape the on-screen keyboard mirrors, so
   * a physical keystroke lights the cap as well as a pointer press.
   */
  get rows(): readonly number[] {
    if (!this.rowCache) this.rowCache = new Uint8Array(8);
    this.rowCache.fill(0);
    for (const key of this.cells) {
      this.rowCache[key >> 3] |= 1 << (key & 7);
    }
    return Array.from(this.rowCache);
  }

  /** Reused row buffer, so `rows` allocates nothing per frame. */
  private rowCache: Uint8Array | null = null;

  releaseAll(): void {
    this.cells.clear();
    this.shiftHeld = this.ctrlHeld = false;
  }
}
