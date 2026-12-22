/**
 * Commodore Plus/4 keyboard: an 8 × 8 matrix, scanned with the TED and PIO 2.
 *
 * The scan is a little unusual. PIO 2 (`$FD30`) selects one of its eight lines
 * at a time, and the TED's keyboard register (`$FF08`) returns the eight column
 * lines of whichever rows are selected: one write and one read give a whole
 * row. A key joins its row line and its column line, so a selected row with a
 * key down pulls that column's bit low.
 *
 * The cells are the machine's real key positions (VICE's `win_sym.vkm`, which
 * is a table of the board's keys), given here as [PIO 2 line][TED bit]:
 *
 *   line 0  DEL RETURN £ HELP F1 F2 F3 @
 *   line 1  3 W A 4 Z S E SHIFT
 *   line 2  5 R D 6 C F T X
 *   line 3  7 Y G 8 B H U V
 *   line 4  9 I J 0 M K O N
 *   line 5  down P L up . : - ,
 *   line 6  left * ; right arrow-left = + /
 *   line 7  1 CLR/HOME CTRL 2 SPACE C= Q RUN/STOP
 *
 * Line 6's arrow-left is the key marked ESC. There is no RESTORE key in the
 * matrix (the RESET button is hardware, outside it), and each of the four function
 * keys carries two: F1/F4, F2/F5, F3/F6 and HELP/F7, the second with SHIFT. Those
 * second halves are aliases onto the same cell. The KERNAL's decode tables at
 * $E026 (plain) and $E067 (shifted) say so: $85 $89 $86 $8C, then $8A $87 $8B $88.
 */

import type { HostKeyEvent } from '@/machines/machine.ts';
import { CbmKeyboard } from '@/machines/shared/cbm/keyboard.ts';

/** The keys, by [PIO 2 line][TED $FF08 bit]. */
export const PLUS4_KEYS: readonly (readonly string[])[] = [
  ['del', 'return', 'pound', 'help', 'f1', 'f2', 'f3', '@'],
  ['3', 'w', 'a', '4', 'z', 's', 'e', 'lshift'],
  ['5', 'r', 'd', '6', 'c', 'f', 't', 'x'],
  ['7', 'y', 'g', '8', 'b', 'h', 'u', 'v'],
  ['9', 'i', 'j', '0', 'm', 'k', 'o', 'n'],
  ['crsr-ud', 'p', 'l', 'arrow-up', '.', ':', '-', ','],
  ['crsr-lr', '*', ';', 'right', 'arrow-left', '=', '+', '/'],
  ['1', 'home', 'ctrl', '2', 'space', 'cbm', 'q', 'stop'],
];

/**
 * The base class's matrix, indexed [column][row]. A key's "column" is the TED's
 * `$FF08` bit and its "row" the PIO 2 line.
 */
export const PLUS4_MATRIX: readonly (readonly string[])[] = (() => {
  const out: string[][] = [];
  for (let col = 0; col < 8; col++) out.push(PLUS4_KEYS.map(line => line[col]));
  return out;
})();

/**
 * The shifted half of each two-way key, on the same cell as its unshifted half
 * (which the matrix above holds).
 */
export const PLUS4_KEY_ALIASES: Readonly<Record<string, string>> = {
  f4: 'f1', f5: 'f2', f6: 'f3', f7: 'help',
  up: 'arrow-up', left: 'crsr-lr',
};

/**
 * Host keys that press different Plus/4 caps than the shared Commodore mapping's:
 * the four arrows are caps of their own here (on the 64 the cursor keys are a
 * separate two-way key), and the function keys pair up differently and end with
 * HELP. SHIFT is part of the chord for the second half of a function key.
 */
const EXTRA_KEYS: Readonly<Record<string, readonly string[]>> = {
  ArrowUp: ['arrow-up'], ArrowDown: ['crsr-ud'], ArrowLeft: ['crsr-lr'], ArrowRight: ['right'],
  F1: ['f1'], F2: ['f2'], F3: ['f3'],
  F4: ['f1', 'lshift'], F5: ['f2', 'lshift'], F6: ['f3', 'lshift'], F7: ['help', 'lshift'],
  F8: ['help'], F9: ['help'],
};

/** Characters the 64 has keys for that are shifted here: up-arrow on 0, left-arrow on =. */
const EXTRA_CHARS: Readonly<Record<string, readonly string[]>> = {
  '^': ['0', 'lshift'], '_': ['=', 'lshift'],
};

export class Plus4Keyboard extends CbmKeyboard {
  /** The caps each held host key pressed through the tables above. */
  private readonly extraHeld = new Map<string, readonly string[]>();

  constructor() { super(PLUS4_MATRIX, PLUS4_KEY_ALIASES); }

  override handleEvent(event: HostKeyEvent, down: boolean): boolean {
    const id = event.code || event.key;
    const held = this.extraHeld.get(id);
    if (!down) {
      if (!held) return super.handleEvent(event, down);
      this.extraHeld.delete(id);
      for (const key of held) this.setKey(key, false);
      return true;
    }
    if (held) return true;   // auto-repeat
    const extra = EXTRA_CHARS[event.key] ?? EXTRA_KEYS[event.code];
    if (extra) {
      this.extraHeld.set(id, extra);
      for (const key of extra) this.setKey(key, true);
      return true;
    }
    return super.handleEvent(event, down);
  }

  override reset(): void {
    super.reset();
    this.extraHeld.clear();
  }

  /**
   * The eight column lines the TED reads back. `pioLines` is the PIO 2 latch:
   * a bit CLEAR is a keyboard line driven low, which is the row the KERNAL
   * selects, and a key down on it pulls its column's bit low. This is the base
   * class's `columnsFor` relation exactly.
   */
  columnsForSelectedLines(pioLines: number): number {
    return this.columnsFor(pioLines & 0xFF);
  }
}
