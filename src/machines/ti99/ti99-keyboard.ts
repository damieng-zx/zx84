/**
 * TI-99/4A keyboard: 48 keys on six columns of eight rows, and ALPHA LOCK.
 *
 * The console picks a column with TMS9901 ports P2-P4 and reads the rows on
 * INT3-INT10, low for a key that is down. Columns 6 and 7 are the joysticks'
 * (`ti99-joysticks.ts`).
 *
 * ALPHA LOCK is outside the matrix: it joins row 4 to P5, so it pulls the row low
 * while P5 is low. While P5 is high it holds the row up against a joystick pushed
 * up, which has less pull than a key, so programs do not see it: TI's manuals say
 * to leave ALPHA LOCK up to use the joysticks. UNVERIFIED: that it never gets
 * through; owners describe it as not working.
 *
 * A host key is taken for the character it types, since the TI has its symbols
 * in places of its own (a double quote is FCTN P, and there is no backspace).
 * With Alt or Control held it is taken for its position instead: Alt is FCTN,
 * as it sits in the same place, and Control is CTRL.
 *
 * What is down is worked out afresh from the host keys held, so a key whose
 * host SHIFT was let go first cannot stick.
 */

import type { HostKeyEvent } from '@/machines/machine.ts';
import { FIRST_STICK_COLUMN, Ti99Joysticks } from './ti99-joysticks.ts';

/** The keys of each column, row 0 first, by their unshifted legends. '\0' is
 *  no key, or one that types nothing. */
const COLUMNS = ['= \n\0\0\0\0\0', '.lo92swx', ',ki83dec', 'mju74frv', 'nhy65gtb', '/;p01aqz'];

export type Cell = readonly [column: number, row: number];
/** The modifier keys, as rows of column 0. */
const FCTN = 1 << 4;
const SHIFT = 1 << 5;
const CTRL = 1 << 6;
const MODIFIERS = FCTN | SHIFT | CTRL;
/** The row ALPHA LOCK shares. */
const ALPHA_LOCK_ROW = 4;

/** SHIFT legends, and the key each is on. */
const SHIFTED = '!1@2#3$4%5^6&7*8(9)0+=:;<,>.-/';
/** Legends on the front of the keys, typed with FCTN. */
const FUNCTION = '[r]t{f}g|a`c_u?i\'o"p~w\\z';

interface Press { readonly cell: Cell; readonly shift: boolean; readonly fctn: boolean }

const CELLS = new Map<string, Cell>();
COLUMNS.forEach((keys, column) => [...keys].forEach((key, row) => { if (key !== '\0') CELLS.set(key, [column, row]); }));

const CHARACTERS = new Map<string, Press>();
for (const [key, cell] of CELLS) {
  CHARACTERS.set(key, { cell, shift: false, fctn: false });
  if (/[a-z]/.test(key)) CHARACTERS.set(key.toUpperCase(), { cell, shift: true, fctn: false });
}
for (const [legends, fctn] of [[SHIFTED, false], [FUNCTION, true]] as const) {
  for (let i = 0; i < legends.length; i += 2) {
    CHARACTERS.set(legends[i], { cell: CELLS.get(legends[i + 1])!, shift: !fctn, fctn });
  }
}

/** Host keys by position, for the FCTN and CTRL combinations. */
const POSITIONS: Readonly<Record<string, string>> = {
  Equal: '=', Period: '.', Comma: ',', Semicolon: ';', Slash: '/', Space: ' ', Enter: '\n', NumpadEnter: '\n',
};

/** Host keys the TI has as FCTN combinations: the cursor keys are FCTN with E,
 *  S, D and X, and FCTN 1, 2 and 4 are DEL, INS and CLEAR (BASIC's break). */
const EDITING: Readonly<Record<string, string>> = {
  ArrowUp: 'e', ArrowLeft: 's', ArrowRight: 'd', ArrowDown: 'x', Backspace: 's', Delete: '1', Insert: '2', Escape: '4',
};

/** Where the key with this unshifted legend is. */
export function ti99Cell(legend: string): Cell | undefined { return CELLS.get(legend); }

function cellAt(code: string): Cell | undefined {
  const letter = /^(?:Key|Digit)(.)$/.exec(code);
  return CELLS.get(letter ? letter[1].toLowerCase() : POSITIONS[code] ?? '');
}

export class Ti99Keyboard {
  readonly joysticks = new Ti99Joysticks();
  /** Keys down, bit n of a column for row n, and the modifiers with them. */
  private readonly keys = new Uint8Array(8);
  private pressedModifiers = 0;
  /** What they are on the way to being. */
  private readonly wantedKeys = new Uint8Array(8);
  private wantedModifiers = 0;
  /** Keys held, by host key. */
  private readonly held = new Map<string, Press>();
  /** Host modifier keys held. */
  private readonly modifiers = new Set<string>();
  /** SHIFT, FCTN and CTRL held on the on-screen keyboard. */
  private panelModifiers = 0;
  /** ALPHA LOCK is down. It is a switch, so a reset leaves it alone. */
  alphaLock = false;

  /** The rows held low with column `column` picked and ALPHA LOCK read or not:
   *  bit n for row n. */
  lowRows(column: number, alphaLockRead: boolean): number {
    if (column >= FIRST_STICK_COLUMN) {
      const stick = this.joysticks.lowRows(column);
      if (!this.alphaLock) return stick;
      return alphaLockRead ? stick | (1 << ALPHA_LOCK_ROW) : stick & ~(1 << ALPHA_LOCK_ROW);
    }
    const low = this.keys[column & 7] | (column === 0 ? this.pressedModifiers : 0);
    return alphaLockRead && this.alphaLock ? low | (1 << ALPHA_LOCK_ROW) : low;
  }

  /** True when the key is one of the TI's. */
  keyDown(e: HostKeyEvent): boolean {
    if (e.code === 'CapsLock') { this.alphaLock = !this.alphaLock; return true; }
    if (/^(Shift|Control|Alt)(Left|Right)$/.test(e.code)) {
      this.modifiers.add(e.code);
      this.scan();
      return true;
    }
    const press = this.pressOf(e);
    if (!press) return false;
    this.held.set(e.code || e.key, press);
    this.scan();
    return true;
  }

  keyUp(e: HostKeyEvent): boolean {
    const known = this.modifiers.delete(e.code) || this.held.delete(e.code || e.key);
    this.scan();
    return known || e.code === 'CapsLock';
  }

  private pressOf(e: HostKeyEvent): Press | undefined {
    const editing = EDITING[e.code];
    if (editing !== undefined) return { cell: CELLS.get(editing)!, shift: false, fctn: true };
    // Alt Gr arrives as Control and Alt together, and types a character.
    const byPosition = e.ctrl !== e.alt;
    const typed = byPosition ? undefined : CHARACTERS.get(e.key);
    if (typed) return typed;
    const cell = cellAt(e.code);
    return cell && { cell, shift: false, fctn: false };
  }

  /** Press the key or keys that type `char`; false when none do. */
  charDown(char: string): boolean {
    const press = CHARACTERS.get(char === '\r' ? '\n' : char);
    if (!press) return false;
    this.held.set(`char:${char}`, press);
    this.scan();
    return true;
  }

  charUp(char: string): void {
    this.held.delete(`char:${char}`);
    this.scan();
  }

  /** Press or release one key of the matrix, for the on-screen keyboard. */
  setCell(column: number, row: number, down: boolean): void {
    if (column === 0 && (MODIFIERS & (1 << row))) {
      if (down) this.panelModifiers |= 1 << row;
      else this.panelModifiers &= ~(1 << row);
    } else if (down) {
      this.held.set(`cell:${column},${row}`, { cell: [column, row], shift: false, fctn: false });
    } else {
      this.held.delete(`cell:${column},${row}`);
    }
    this.scan();
  }

  isDown(column: number, row: number): boolean {
    return ((this.keys[column] | (column === 0 ? this.pressedModifiers : 0)) & (1 << row)) !== 0;
  }

  releaseAll(): void {
    this.held.clear();
    this.modifiers.clear();
    this.panelModifiers = 0;
    this.joysticks.releaseAll();
    this.scan();
  }

  private host(name: string): boolean {
    return this.modifiers.has(`${name}Left`) || this.modifiers.has(`${name}Right`);
  }

  /** Work out the keys wanted from what is held. A key going up does so at once,
   *  and so does one going down that wants no other SHIFT, FCTN or CTRL than is
   *  down already; the rest is left to {@link frame}. */
  private scan(): void {
    const ctrl = this.host('Control'), alt = this.host('Alt');
    // A typed character says for itself whether it wants SHIFT: the host's own
    // counts only on its own, or in a combination made by position.
    let shift = this.host('Shift') && (this.held.size === 0 || ctrl !== alt);
    let fctn = alt && !ctrl;
    this.wantedKeys.fill(0);
    for (const press of this.held.values()) {
      this.wantedKeys[press.cell[0]] |= 1 << press.cell[1];
      shift ||= press.shift;
      fctn ||= press.fctn;
    }
    this.wantedModifiers = (shift ? SHIFT : 0) | (fctn ? FCTN : 0) | (ctrl && !alt ? CTRL : 0) | this.panelModifiers;

    const wereDown = this.keys.some((bits) => bits !== 0);
    this.keys.forEach((bits, column) => { this.keys[column] = bits & this.wantedKeys[column]; });
    if (this.pressedModifiers === this.wantedModifiers) this.keys.set(this.wantedKeys);
    else if (!wereDown) this.pressedModifiers = this.wantedModifiers;
  }

  /** Once a frame: carry on towards the keys wanted, SHIFT, FCTN and CTRL one
   *  frame and the key itself the next. The console reads those three before the
   *  other columns, so keys that closed together would now and then be read
   *  between the two, and FCTN P give a P. */
  frame(): void {
    if (this.pressedModifiers !== this.wantedModifiers) this.pressedModifiers = this.wantedModifiers;
    else this.keys.set(this.wantedKeys);
  }
}
