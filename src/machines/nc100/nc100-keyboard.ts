/**
 * Nc100Keyboard — the 64 keys of an NC100, NC150 or NC200 as ten bytes, B0h-B9h.
 *
 * The gate array scans the matrix every 10ms and a pressed key sets its bit in
 * one of the ten bytes (active high). Reading B9h acknowledges the key-scan
 * interrupt; that is the I/O decode's business, not this class's.
 *
 * The layout below was read out of the A2 (UK) firmware. Its scan routine turns
 * a byte and bit into a key number, 1 to 64, that runs along the keyboard from
 * Stop at the top left to the cursor keys at the bottom right; pressing each in
 * turn and watching what the firmware's key reader returned gave the legends.
 * The NC200 has the same keys, with eight of the top row's wired elsewhere.
 *
 * The four coloured keys the firmware's menus ask for are Function (yellow), ←
 * (red), → (green) and ↓ (blue). The NC150 and NC200 have a fifth, ↑ (white).
 *
 * The NC150's keys are the NC100's with other characters on them. What each types
 * comes from pressing it, alone and with Shift and Symbol, on both firmwares.
 *
 * Host keys that print are routed by the character they produce, so a PC user of
 * any layout gets the character they typed: while such a key is held the
 * Notepad's Shift follows what the character needs, and Symbol goes down with it
 * if it needs that. Letters keep the host's own Shift. With Control, Function or
 * Symbol held the key goes by position instead, since those pick a command by its
 * key; but where the letters are not where a UK keyboard has them, a letter still
 * goes to the key that types it, so Function+Q is the same command from any PC.
 *
 * The firmware takes one new key from each scan and loses any other that arrived
 * with it. Fingers are never that close together but a frame's worth of host
 * events can be, so those go into the matrix one key per scan, in order. A key
 * that comes up and goes down again is held back until a scan has seen it up.
 * The next key waits for the scan after the one it was read in: the NC200 reads
 * the ten bytes twice over and compares them, and they must not change between.
 */

import type { HostKeyEvent } from '@/machines/machine.ts';
import type { Nc100Model, NcLanguage } from './models.ts';

export const NC100_KEY_ROWS = 10;

/** [byte, bit] in the ten key bytes. */
export type Nc100Cell = readonly [row: number, bit: number];

/** Every key by its legend. */
export const NC100_KEYS = {
  Stop: [1, 2],
  1: [2, 2], 2: [3, 1], 3: [3, 0], 4: [4, 0], 5: [1, 6], 6: [6, 0],
  7: [7, 1], 8: [8, 0], 9: [9, 1], 0: [9, 0], '-': [8, 1], '=': [7, 0],
  DelRight: [6, 2], DelLeft: [9, 2],
  Tab: [2, 3],
  Q: [3, 2], W: [3, 3], E: [3, 4], R: [4, 6], T: [5, 4], Y: [5, 5],
  U: [7, 5], I: [8, 5], O: [9, 6], P: [9, 3], '[': [8, 3], ']': [8, 2],
  Return: [0, 4], CapsLock: [2, 0],
  A: [4, 4], S: [3, 6], D: [3, 7], F: [4, 7], G: [5, 6], H: [6, 6],
  J: [8, 6], K: [7, 7], L: [9, 5], ';': [9, 4], "'": [8, 4], '#': [6, 4],
  ShiftLeft: [0, 0],
  Z: [4, 2], X: [4, 3], C: [5, 7], V: [5, 3], B: [5, 2], N: [6, 7], M: [7, 6],
  ',': [8, 7], '.': [9, 7], '/': [6, 5],
  ShiftRight: [0, 1],
  Up: [7, 3],
  Function: [1, 0], Control: [1, 1], Symbol: [2, 1], Space: [1, 3], '\\': [7, 2],
  Menu: [7, 4], Left: [0, 3], Right: [6, 3], Down: [6, 1],
} as const satisfies Readonly<Record<string, Nc100Cell>>;

export type NcKeys = Readonly<Record<keyof typeof NC100_KEYS, Nc100Cell>>;

/** The NC200's, as its v2.01 firmware and CP/Mish's driver both have them. */
export const NC200_KEYS: NcKeys = {
  ...NC100_KEYS,
  4: [0, 2], 5: [2, 4], 6: [2, 6], 7: [4, 1], 8: [4, 0], 9: [1, 7], 0: [9, 1], '=': [7, 1],
};

export function ncKeys(model: Nc100Model): NcKeys { return model === 'nc200' ? NC200_KEYS : NC100_KEYS; }

/** Host key → cell by position, on a PC's own layout. */
function codeCells(K: NcKeys): Readonly<Record<string, Nc100Cell>> {
  const map: Record<string, Nc100Cell> = {
    Escape: K.Stop,
    Minus: K['-'], Equal: K['='], Backspace: K.DelLeft, Delete: K.DelRight,
    Tab: K.Tab, BracketLeft: K['['], BracketRight: K[']'],
    Enter: K.Return, NumpadEnter: K.Return, CapsLock: K.CapsLock,
    Semicolon: K[';'], Quote: K["'"], Backslash: K['#'], IntlBackslash: K['\\'],
    Comma: K[','], Period: K['.'], Slash: K['/'], Space: K.Space,
    ShiftLeft: K.ShiftLeft, ShiftRight: K.ShiftRight,
    ControlLeft: K.Control, ControlRight: K.Control,
    AltLeft: K.Function, AltRight: K.Symbol,
    // Alt belongs to the browser or the desktop in some combinations, so
    // Function and Symbol are on function keys too.
    F1: K.Function, F2: K.Symbol,
    F10: K.Menu, ContextMenu: K.Menu,
    ArrowUp: K.Up, ArrowDown: K.Down, ArrowLeft: K.Left, ArrowRight: K.Right,
  };
  for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') map[`Key${c}`] = K[c as keyof typeof K];
  for (const c of '0123456789') map[`Digit${c}`] = map[`Numpad${c}`] = K[c as unknown as keyof typeof K];
  return map;
}

type KeyId = keyof typeof NC100_KEYS;

/** What a key types alone, with Shift and with Symbol. A space is for nothing, or
 *  for an accent that waits for its letter. A missing letter types itself. */
type KeyChars = Readonly<Partial<Record<KeyId, string>>>;

const UK_KEY_CHARS: KeyChars = {
  1: '1!', 2: '2"', 3: '3£', 4: '4$', 5: '5%', 6: '6^', 7: '7&', 8: '8*', 9: '9(', 0: '0)', '-': '-_', '=': '=+',
  '[': '[{', ']': ']}', ';': ';:', "'": "'@", '#': '#~', ',': ',<', '.': '.>', '/': '/?', '\\': '\\|',
};

const KEY_CHARS: Readonly<Record<NcLanguage, KeyChars>> = {
  uk: UK_KEY_CHARS,
  en: UK_KEY_CHARS,
  fr: {
    1: '&1', 2: 'é2~', 3: '"3#', 4: "'4{", 5: '(5[', 6: '-6|', 7: 'è7`', 8: '_8\\', 9: 'ç9^', 0: 'à0@',
    '-': ')°]', '=': '=+}',
    Q: 'aAä', W: 'zZ', E: 'eEæ', U: 'uUü', O: 'oOö', P: 'pP¶', ']': '$£',
    A: 'qQ¼', S: 'sSß', ';': 'mM½', "'": 'ù%', '#': '*µ',
    Z: 'wW', N: 'nNñ', M: ',?¿', ',': ';.', '.': ':/', '/': '!§¡', '\\': '<>«',
  },
  it: {
    1: '1!¡', 2: '2"', 3: '3£', 4: '4$~', 5: '5%', 6: '6&\\', 7: '7/', 8: '8({', 9: '9)}', 0: '0=', '-': "'?¿", '=': 'ì^',
    Q: 'qQ¼', E: 'eEæ', U: 'uUü', O: 'oOö', P: 'pP¶', '[': 'èé[', ']': '+*]',
    A: 'aAä', S: 'sSß', H: 'hH½', ';': 'òç@', "'": 'à #', '#': 'ù§',
    C: 'cC', N: 'nNñ', M: 'mMµ', ',': ',;', '.': '.:', '/': '-_', '\\': '<>|',
  },
};

interface CharKey { readonly cell: Nc100Cell; readonly shift: boolean; readonly symbol: boolean }

/** Printable character → the key that types it. */
function charKeys(K: NcKeys, language: NcLanguage): Readonly<Record<string, CharKey>> {
  const map: Record<string, CharKey> = {
    ' ': { cell: K.Space, shift: false, symbol: false }, '\n': { cell: K.Return, shift: false, symbol: false },
  };
  const chars = KEY_CHARS[language];
  // With Symbol last: where a character is on two keys, the plainer one has it.
  for (let level = 0; level < 3; level++) {
    for (const id of Object.keys(K) as KeyId[]) {
      const types = chars[id] ?? (/^[A-Z]$/.test(String(id)) ? `${id}`.toLowerCase() + id : '');
      const ch = types[level] ?? ' ';
      if (ch !== ' ') map[ch] ??= { cell: K[id], shift: level === 1, symbol: level === 2 };
    }
  }
  return map;
}

/** One held host key: its cell, whether it forces Shift on or off, and whether it
 *  brings Symbol with it. */
interface HeldKey { readonly cell: Nc100Cell; readonly shift: boolean | null; readonly symbol?: boolean }

/** A change waiting for the matrix. `down` is the cell it presses, if any;
 *  `apply` returns true if it puts a new key down. */
interface Change { readonly down: Nc100Cell | null; readonly apply: () => boolean }

/** Scans a new key is held for when nothing reads the matrix. */
const UNREAD_SCANS = 5;

export class Nc100Keyboard {
  /** Press counts per cell: two host keys can hold one of the Notepad's. */
  private readonly counts = new Uint8Array(NC100_KEY_ROWS * 8);
  private readonly rows = new Uint8Array(NC100_KEY_ROWS);
  private readonly held = new Map<string, HeldKey>();
  private forceOn = 0;
  private forceOff = 0;
  private forceSymbol = 0;
  /** Host key changes waiting for the matrix. */
  private readonly queue: Change[] = [];
  /** Cells that have come up since the matrix was last read, a byte per row. */
  private readonly lifted = new Uint8Array(NC100_KEY_ROWS);
  /** Something is in the matrix that a program has to read before the next change. */
  private unread = false;
  private unreadScans = 0;
  /** The program has read the whole matrix since it last changed. */
  private wasRead = false;
  private readonly codeCells: Readonly<Record<string, Nc100Cell>>;
  private readonly charKeys: Readonly<Record<string, CharKey>>;

  constructor(readonly keys: NcKeys = NC100_KEYS, private readonly language: NcLanguage = 'uk') {
    this.codeCells = codeCells(keys);
    this.charKeys = charKeys(keys, language);
  }

  /** Key byte `row` (0-9), as read from port B0h + row. */
  read(row: number): number {
    const value = this.rows[row];
    if (this.forceSymbol > 0 && row === this.keys.Symbol[0]) return value | 1 << this.keys.Symbol[1];
    if (row !== 0) return value;
    // A character key says what Shift has to be while it is down.
    if (this.forceOn > 0) return (value & 0x03) !== 0 ? value : value | 0x01;
    return this.forceOff > 0 ? value & ~0x03 : value;
  }

  press(row: number, bit: number): void {
    this.wasRead = false;
    this.counts[row * 8 + bit]++;
    this.rows[row] |= 1 << bit;
  }

  release(row: number, bit: number): void {
    const i = row * 8 + bit;
    this.wasRead = false;
    if (this.counts[i] > 0) this.counts[i]--;
    if (this.counts[i] === 0) {
      this.lifted[row] |= this.rows[row] & (1 << bit);
      this.rows[row] &= ~(1 << bit);
    }
  }

  /** Any key is down. */
  get anyDown(): boolean {
    for (let i = 0; i < NC100_KEY_ROWS; i++) if (this.rows[i] !== 0) return true;
    return false;
  }

  reset(): void {
    this.counts.fill(0);
    this.rows.fill(0);
    this.held.clear();
    this.forceOn = this.forceOff = this.forceSymbol = 0;
    this.queue.length = 0;
    this.lifted.fill(0);
    this.unread = this.wasRead = false;
  }

  /** The program has read the whole matrix. */
  matrixRead(): void { this.wasRead = true; }

  /** The gate array has scanned the keys again: the next change can go in, once
   *  the last has been read. */
  scan(): void {
    if (!this.wasRead && !(this.unread && ++this.unreadScans >= UNREAD_SCANS)) return;
    this.unread = false;
    this.lifted.fill(0);
    this.drain();
  }

  private enqueue(down: Nc100Cell | null, apply: () => boolean): void {
    this.queue.push({ down, apply });
    this.drain();
  }

  private drain(): void {
    while (!this.unread && this.queue.length > 0) {
      const { down, apply } = this.queue[0];
      this.unreadScans = 0;
      if (down !== null && (this.lifted[down[0]] & (1 << down[1])) !== 0) {
        this.unread = true;                            // let a scan see it up first
        return;
      }
      this.queue.shift();
      this.unread = apply();
    }
  }

  private hold(id: string, key: HeldKey): void {
    if (this.held.has(id)) return;                     // auto-repeat: already down
    this.held.set(id, key);
    // A Shift this key brings with it is a new key too, and has to come first.
    if (key.shift === true) {
      this.enqueue(null, () => {
        const alreadyDown = (this.read(0) & 0x03) !== 0;
        this.forceOn++;
        this.wasRead = false;
        return !alreadyDown;
      });
    }
    if (key.symbol) {
      this.enqueue(null, () => {
        const [row, bit] = this.keys.Symbol;
        const alreadyDown = (this.read(row) & (1 << bit)) !== 0;
        this.forceSymbol++;
        if (key.shift === false) this.forceOff++;      // Symbol with Shift types nothing
        this.wasRead = false;
        return !alreadyDown;
      });
    }
    this.enqueue(key.cell, () => {
      if (key.shift === false && !key.symbol) this.forceOff++;
      this.press(key.cell[0], key.cell[1]);
      return true;
    });
  }

  private letGo(id: string): boolean {
    const key = this.held.get(id);
    if (key === undefined) return false;
    this.held.delete(id);
    this.enqueue(null, () => {
      this.release(key.cell[0], key.cell[1]);
      if (key.shift === true) this.forceOn--;
      else if (key.shift === false) this.forceOff--;
      if (key.symbol) this.forceSymbol--;
      return false;
    });
    return true;
  }

  private get commandHeld(): boolean {
    const { Control, Function: Fn, Symbol: Sym } = this.keys;
    for (const { cell } of this.held.values()) if (cell === Control || cell === Fn || cell === Sym) return true;
    return false;
  }

  /** Map a host key onto the matrix; false = not a key this keyboard has. */
  handleEvent(e: HostKeyEvent, down: boolean): boolean {
    if (!down) return this.letGo(e.code);
    const byPosition = this.codeCells[e.code] as Nc100Cell | undefined;
    const isLetter = /^[A-Za-z]$/.test(e.key);
    if (e.key.length === 1 && (!this.commandHeld || (isLetter && this.language !== 'uk'))) {
      const typed = this.charKeys[e.key] as CharKey | undefined;
      if (typed) {
        // The Notepad has a Caps Lock of its own, so a letter leaves Shift to the host's.
        this.hold(e.code, isLetter ? { cell: typed.cell, shift: null } : typed);
        return true;
      }
    }
    if (byPosition === undefined) return false;
    this.hold(e.code, { cell: byPosition, shift: null });
    return true;
  }

  /** Press the key that types `ch`; false when the keyboard cannot type it. */
  charDown(ch: string): boolean {
    const typed = this.charKeys[ch] as CharKey | undefined;
    if (!typed) return false;
    this.hold(`char:${ch}`, typed);
    return true;
  }

  /** Press or release one key by its cell, as the on-screen keyboard does. */
  setCell(cell: Nc100Cell, down: boolean): void {
    const id = `cell:${cell[0]},${cell[1]}`;
    if (down) this.hold(id, { cell, shift: null });
    else this.letGo(id);
  }

  charUp(ch: string): void { this.letGo(`char:${ch}`); }
}
