/**
 * The keyboard and the two joysticks, which share a 74156 decoder.
 *
 * P12 low enables the decoder and P20 to P22 choose one of its outputs. Outputs 0
 * to 5 are the rows of the keyboard. A 74148 turns the row's eight columns into a
 * number on P25 to P27, inverted, with P24 low while any key in the row is down.
 * It gives the highest column that is down, so two keys in a row read as one.
 *
 *            0   1   2   3   4      5   6      7
 *   row 0    0   1   2   3   4      5   6      7
 *   row 1    8   9          SPACE   ?   L      P
 *   row 2    +   W   E   R   T      U   I      O
 *   row 3    Q   S   D   F   G      H   J      K
 *   row 4    A   Z   X   C   V      B   M      .
 *   row 5    -   ×   ÷   =   YES/Y  NO/N CLEAR ENTER
 *
 * The G7400 has two more rows, on outputs 6 and 7:
 *
 *   row 6    RET LOCK  :   |   ]      ¨   ,      <
 *   row 7   SHIFT BREAK CNTL                    ESC
 *
 * (Boris, appendix A. The BIOS's key numbers, 8 × row + column, are also the
 * numbers of the same characters in the video chip.)
 *
 * Outputs 0 and 1 also feed the common contact of the right and the left
 * joystick, whose switches pull lines of the 8048's bus low.
 */

import type { HostKeyEvent } from '@/machines/machine.ts';

const ROWS = 6;
const PLUS_ROWS = 8;
const P12_DISABLE = 0x04;

export type StickPort = 'left' | 'right';

/** Bus lines the joystick's switches pull low. */
const STICK_BITS: Readonly<Record<string, number>> = { up: 0x01, right: 0x02, down: 0x04, left: 0x08, fire: 0x10 };

type Cell = readonly [row: number, bit: number];

/** The matrix by character, in order of row and column. */
const LAYOUT: readonly (readonly string[])[] =
  ['01234567', '89\0\0 ?LP', '+WERTUIO', 'QSDFGHJK', 'AZXCVBM.', '-*/=YN\b\r'].map(row => [...row]);
/** The G7400's other two rows. Its RET is a key apart from ENTER. */
const PLUS_LAYOUT = [
  ...LAYOUT,
  ['Return', 'CapsLock', ':', '|', ']', '¨', ',', '<'],
  ['Shift', 'Pause', 'Control', '\0', '\0', '\0', '\0', 'Escape'],
];
const SHIFT: Cell = [7, 0];

/** What SHIFT makes of the G7400's keys. */
const PLUS_SHIFTED: Readonly<Record<string, string>> = {
  '#': '0', '!': '1', '"': '2', '£': '3', $: '4', '%': '5', '&': '6', "'": '7', '(': '8', ')': '9',
  ';': '\b', _: '\r', '*': ':', '@': '|', '[': ']', '^': '¨', '/': ',', '>': '<',
};

const cellsOf = (layout: readonly (readonly string[])[]): ReadonlyMap<string, Cell> => new Map(
  layout.flatMap((keys, row) => keys.map((ch, bit) => [ch, [row, bit]] as const)).filter(([ch]) => ch !== '\0'));
const CELLS = cellsOf(LAYOUT);
const PLUS_CELLS = cellsOf(PLUS_LAYOUT);

/** Where a key is in the matrix, by its character or name in the layout. */
export function cellOfChar(ch: string, plus = false): Cell | undefined {
  return (plus ? PLUS_CELLS : CELLS).get(ch);
}

/** Characters and key names with another spelling. */
const ALIASES: Readonly<Record<string, string>> = {
  '×': '*', '÷': '/', '\n': '\r', Enter: '\r', Backspace: '\b', Delete: '\b',
};

/** Host keys by position, for when the character says nothing. */
const CODES: Readonly<Record<string, string>> = {
  Space: ' ', Enter: '\r', NumpadEnter: '\r', Backspace: '\b', Delete: '\b',
  Minus: '-', Equal: '=', Period: '.', Slash: '/',
  NumpadAdd: '+', NumpadSubtract: '-', NumpadMultiply: '*', NumpadDivide: '/', NumpadDecimal: '.',
};
/** On the G7400 these come first: × and ÷ are keys, but so are * and / with SHIFT. */
const PLUS_CODES: Readonly<Record<string, string>> = {
  NumpadMultiply: '*', NumpadDivide: '/', NumpadEnter: 'Return',
};

function cellFor(e: HostKeyEvent, cells: ReadonlyMap<string, Cell>): Cell | undefined {
  const byKey = cells.get(ALIASES[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key));
  if (byKey) return byKey;
  const letterOrDigit = /^(?:Key|Digit|Numpad)([A-Z0-9])$/.exec(e.code)?.[1];
  const char = letterOrDigit ?? CODES[e.code];
  return char === undefined ? undefined : cells.get(char);
}

interface Press {
  readonly cell: Cell;
  /** SHIFT as the character needs it, where the host's own does not say so. */
  readonly shift?: boolean;
}

function pressFor(e: HostKeyEvent, plus: boolean): Press | undefined {
  const plusKey = plus ? PLUS_CELLS.get(PLUS_CODES[e.code]) : undefined;
  if (plusKey) return { cell: plusKey };
  const base = plus ? PLUS_SHIFTED[e.key] : undefined;
  const shifted = base === undefined ? undefined : PLUS_CELLS.get(base);
  if (shifted) return e.shift ? { cell: shifted } : { cell: shifted, shift: true };
  const cell = cellFor(e, plus ? PLUS_CELLS : CELLS);
  if (!cell) return undefined;
  const plainSymbol = plus && e.shift && e.key.length === 1 && !/[a-z]/i.test(e.key);
  return plainSymbol ? { cell, shift: false } : { cell };
}

export class VideopacKeyboard {
  /** Eight columns a row, low while down. */
  readonly rows: Uint8Array;
  /** Sources holding each key: a host key and the pointer can hold the same one. */
  private readonly holds: Uint8Array;
  /** What each host key pressed, which is what its release lets go. */
  private readonly down = new Map<string, Press>();
  private readonly sticks: Record<StickPort, number> = { left: 0xFF, right: 0xFF };
  /** The joystick the cartridge gives player 1. Player 2 has the other. */
  private first: StickPort = 'right';
  /** Reads of the keyboard or a joystick, for the frame probe's lights. */
  keyReads = 0;
  stickReads = 0;

  /** `plus`: the G7400's keyboard. */
  constructor(private readonly plus = false) {
    const rows = plus ? PLUS_ROWS : ROWS;
    this.rows = new Uint8Array(rows).fill(0xFF);
    this.holds = new Uint8Array(rows * 8);
  }

  releaseAll(): void {
    this.rows.fill(0xFF);
    this.holds.fill(0);
    this.down.clear();
    this.centreSticks();
  }

  private centreSticks(): void { this.sticks.left = this.sticks.right = 0xFF; }

  /** Give player 1 this joystick. A direction held on the other would stay down,
   *  as its release goes to the new one. */
  setFirstStick(port: StickPort): void {
    if (port === this.first) return;
    this.first = port;
    this.centreSticks();
  }

  /** The joystick a player has by the cartridge, players counted from 0. */
  stickFor(player: number): StickPort {
    if (player === 0) return this.first;
    return this.first === 'right' ? 'left' : 'right';
  }

  setKey(row: number, bit: number, pressed: boolean): void {
    const at = row * 8 + bit;
    if (pressed) this.holds[at]++;
    else if (this.holds[at] > 0) this.holds[at]--;
    if (this.holds[at] > 0) this.rows[row] &= ~(1 << bit);
    else this.rows[row] |= 1 << bit;
  }

  handleEvent(e: HostKeyEvent, pressed: boolean): boolean {
    const id = e.code || e.key;
    const held = this.down.get(id);
    if (pressed) {
      if (held) return true; // auto-repeat
      const press = pressFor(e, this.plus);
      if (!press) return false;
      this.down.set(id, press);
      this.setKey(press.cell[0], press.cell[1], true);
      if (press.shift) this.setKey(SHIFT[0], SHIFT[1], true);
      return true;
    }
    if (!held) return false;
    this.down.delete(id);
    this.setKey(held.cell[0], held.cell[1], false);
    if (held.shift) this.setKey(SHIFT[0], SHIFT[1], false);
    return true;
  }

  /** The columns down in a row. SHIFT is let go under a host key that needs the
   *  host's SHIFT for a character the G7400 has without. */
  private columns(row: number): number {
    const down = ~this.rows[row] & 0xFF;
    if (row !== SHIFT[0] || this.down.size === 0) return down;
    for (const { shift } of this.down.values()) if (shift === false) return down & ~(1 << SHIFT[1]);
    return down;
  }

  joystick(port: StickPort, dir: string, pressed: boolean): void {
    const bit = STICK_BITS[dir];
    if (bit === undefined) return;
    if (pressed) this.sticks[port] &= ~bit;
    else this.sticks[port] |= bit;
  }

  /** What the board puts on port 2's pins, for the levels of ports 1 and 2. */
  port2(p1: number, p2: number): number {
    const row = p2 & 7;
    if ((p1 & P12_DISABLE) !== 0 || row >= this.rows.length) return 0xFF;
    this.keyReads++;
    const down = this.columns(row);
    if (down === 0) return 0xFF;
    const column = 31 - Math.clz32(down);
    return ((7 - column) << 5) | 0x0F;
  }

  /** What the joysticks put on the bus. */
  bus(p1: number, p2: number): number {
    const select = p2 & 7;
    if ((p1 & P12_DISABLE) !== 0 || select > 1) return 0xFF;
    this.stickReads++;
    return select === 0 ? this.sticks.right : this.sticks.left;
  }
}
