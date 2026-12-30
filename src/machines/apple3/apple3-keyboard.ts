/**
 * Apple III keyboard.
 *
 * An AY-5-3600 encoder turns each key into a byte, which the CPU reads at
 * $C000 with the strobe in place of the top bit; the top bit itself, set for
 * keys that are not ordinary characters, is at $C008 with the state of the
 * modifier keys. The encoder has no lower case: a letter gives its capital
 * whatever SHIFT and ALPHA LOCK are doing, and SOS makes it small from what
 * $C008 says. A key held down repeats after half a second, ten times a second,
 * or three times as fast with the solid Apple key.
 */

import type { HostKeyEvent } from '@/machines/machine.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

/** A key's byte plain, with SHIFT, with CONTROL and with both. */
type Codes = readonly [plain: number, shift: number, control: number, both: number];

/** Keys CONTROL does nothing to. */
const pair = (plain: number, shift: number): Codes => [plain, shift, plain, plain];
const same = (code: number): Codes => [code, code, code, code];

export const APPLE3_KEYS: Readonly<Record<string, Codes>> = {
  Escape: same(0x9B),
  Digit1: pair(0x31, 0x21),
  Digit2: [0x32, 0x40, 0x32, 0x00],
  Digit3: pair(0x33, 0x23),
  Digit4: pair(0x34, 0x24),
  Digit5: pair(0x35, 0x25),
  Digit6: [0x36, 0x5E, 0x36, 0x1E],
  Digit7: pair(0x37, 0x26),
  Digit8: pair(0x38, 0x2A),
  Digit9: pair(0x39, 0x28),
  Digit0: pair(0x30, 0x29),
  Minus: [0x2D, 0x5F, 0x2D, 0x1F],
  Equal: pair(0x3D, 0x2B),
  Tab: same(0x89),
  Backslash: [0x5C, 0x7C, 0x7F, 0x1C],
  Backquote: pair(0x60, 0x7E),
  BracketLeft: [0x5B, 0x7B, 0x1B, 0x1B],
  BracketRight: [0x5D, 0x7D, 0x1D, 0x1D],
  Semicolon: pair(0x3B, 0x3A),
  Quote: pair(0x27, 0x22),
  Comma: pair(0x2C, 0x3C),
  Period: pair(0x2E, 0x3E),
  Slash: pair(0x2F, 0x3F),
  // The Plus only. ASCII's DEL, as the //e's key sends; unverified.
  Delete: same(0x7F),
  Enter: same(0x0D),
  Space: same(0xA0),
  ArrowUp: same(0x8B),
  ArrowDown: same(0x8A),
  ArrowLeft: same(0x88),
  ArrowRight: same(0x95),
  NumpadEnter: same(0x8D),
  NumpadDecimal: same(0xAE),
  NumpadSubtract: same(0xAD),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, n) => [`Numpad${n}`, same(0xB0 + n)])),
  ...Object.fromEntries(Array.from({ length: 26 }, (_, n): [string, Codes] =>
    [`Key${String.fromCharCode(65 + n)}`, [0x41 + n, 0x41 + n, n + 1, n + 1]])),
};

/** The key and SHIFT that give each character, once SOS has seen to case. */
const TYPED = new Map<string, { code: string; shift: boolean }>();
for (const [code, [plain, shift]] of Object.entries(APPLE3_KEYS)) {
  if (code.startsWith('Numpad') || code === 'Delete' || plain >= 0x80) continue;
  if (code.startsWith('Key')) TYPED.set(String.fromCharCode(plain + 0x20), { code, shift: false });
  else TYPED.set(String.fromCharCode(plain), { code, shift: false });
  TYPED.set(String.fromCharCode(shift), { code, shift: true });
}
for (const [ch, code] of [[' ', 'Space'], ['\r', 'Enter'], ['\n', 'Enter'], ['\t', 'Tab'], ['\x1b', 'Escape'], ['\b', 'ArrowLeft']]) {
  TYPED.set(ch, { code, shift: false });
}

/** Host keys the Apple III has under another name. */
const ALIASES: Readonly<Record<string, string>> = { Backspace: 'ArrowLeft', Delete: 'ArrowLeft' };
const PLUS_ALIASES: Readonly<Record<string, string>> = { Backspace: 'ArrowLeft' };

const MODIFIERS = new Set([
  'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'CapsLock',
]);

const REPEAT_DELAY = 30;
const REPEAT_PERIOD = 6;
const FAST_REPEAT_PERIOD = 2;

export class Apple3Keyboard {
  /** A key has put a byte in the latch. */
  onKey: () => void = () => {};
  /** ALPHA LOCK, which latches down. */
  alphaLock = false;
  private latch = 0;
  private strobe = false;
  private readonly held = new Set<string>();
  /** The key that repeats: the last one pressed, while it is down. */
  private repeating = '';
  private repeatIn = 0;
  /** A typed character is held: it, not the modifier keys, says what case is. */
  private typed: { code: string; shift: boolean } | null = null;
  private readonly aliases: Readonly<Record<string, string>>;

  /** The Plus has a DELETE key. */
  constructor(plus = false) { this.aliases = plus ? PLUS_ALIASES : ALIASES; }

  get strobeActive(): boolean { return this.strobe; }
  isHeld(id: string): boolean { return this.held.has(id); }
  get shiftHeld(): boolean { return this.held.has('ShiftLeft') || this.held.has('ShiftRight'); }
  get ctrlHeld(): boolean { return this.held.has('ControlLeft') || this.held.has('ControlRight'); }

  /** Press or release a key by the DOM code its cap goes by. */
  press(code: string, down: boolean, shift = this.shiftHeld, ctrl = this.ctrlHeld): boolean {
    code = this.aliases[code] ?? code;
    if (MODIFIERS.has(code)) {
      if (code === 'CapsLock') { if (down) this.alphaLock = !this.alphaLock; }
      else if (down) this.held.add(code);
      else this.held.delete(code);
      return true;
    }
    const codes = APPLE3_KEYS[code];
    if (!codes) return false;
    if (!down) {
      this.held.delete(code);
      if (this.repeating === code) this.repeating = '';
      return true;
    }
    // The host's own repeats are not the machine's.
    if (this.held.has(code)) return true;
    this.held.add(code);
    this.latch = codes[(shift ? 1 : 0) | (ctrl ? 2 : 0)];
    this.repeating = code;
    this.repeatIn = REPEAT_DELAY;
    this.send();
    return true;
  }

  handleEvent(e: HostKeyEvent, down: boolean): boolean {
    return this.press(e.code, down, e.shift || this.shiftHeld, e.ctrl || this.ctrlHeld);
  }

  /** Press the key that types a character, as a host that sends text does. */
  typeChar(ch: string, down: boolean): boolean {
    const key = TYPED.get(ch);
    if (!key) return false;
    this.typed = down ? key : null;
    return this.press(key.code, down, key.shift, false);
  }

  private send(): void {
    this.strobe = true;
    this.onKey();
  }

  /** Once a frame: the repeat. */
  tick(): void {
    if (this.repeating === '' || --this.repeatIn > 0) return;
    this.repeatIn = this.held.has('AltRight') ? FAST_REPEAT_PERIOD : REPEAT_PERIOD;
    this.send();
  }

  /** $C000. */
  readData(): number { return (this.latch & 0x7F) | (this.strobe ? 0x80 : 0); }

  /** $C008. All but the strobe, SHIFT and the top bit read 0 for a key down. */
  readModifiers(): number {
    const shift = this.typed ? this.typed.shift : this.shiftHeld;
    const alpha = this.alphaLock && !this.typed;
    return (this.latch & 0x80) | 0x40
      | (this.held.has('AltRight') ? 0 : 0x20) | (this.held.has('AltLeft') ? 0 : 0x10)
      | (alpha ? 0 : 0x08) | (this.ctrlHeld ? 0 : 0x04)
      | (shift ? 0x02 : 0) | (this.strobe ? 0x01 : 0);
  }

  clearStrobe(): void { this.strobe = false; }

  /** Let go of every key. */
  release(): void {
    this.held.clear();
    this.repeating = '';
    this.typed = null;
  }

  reset(): void {
    this.release();
    this.latch = 0;
    this.strobe = false;
  }

  /** Keys held on the host are live input, not machine state. */
  saveState(w: StateWriter): void { w.u8(this.latch); w.bool(this.strobe); w.bool(this.alphaLock); }
  loadState(r: StateReader): void {
    this.release();
    this.latch = r.u8(); this.strobe = r.bool(); this.alphaLock = r.bool();
  }
}
