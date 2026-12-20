import type { HostKeyEvent, InputService } from '@/machines/machine.ts';

// In column order, low five contacts on FE and the other three on F9.
const rows = [
  ['Shift', 'z', 'x', 'c', 'v', 'F1', 'F2', 'F3'],
  ['a', 's', 'd', 'f', 'g', 'F4', 'F5', 'F6'],
  ['q', 'w', 'e', 'r', 't', 'F7', 'F8', 'F9'],
  ['1', '2', '3', '4', '5', 'Escape', 'Tab', 'CapsLock'],
  ['0', '9', '8', '7', '6', '-', '+', 'Delete'],
  ['p', 'o', 'i', 'u', 'y', '=', '"', 'F0'],
  ['Enter', 'l', 'k', 'j', 'h', ';', ':', 'Edit'],
  [' ', 'Symbol', 'm', 'n', 'b', ',', '.', 'Inv'],
  ['Control', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'],
];
const contacts = new Map<string, number>();
rows.forEach((row, r) => row.forEach((name, c) => contacts.set(name, r * 8 + c)));

const physical: Record<string, string> = {
  ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Control', ControlRight: 'Control',
  AltLeft: 'Symbol', AltRight: 'Symbol', Backspace: 'Delete', NumpadEnter: 'Enter',
  Space: ' ', PageUp: 'F9', F10: 'F0', Insert: 'Edit', Home: 'Inv',
  Minus: '-', Equal: '=', Quote: '"', Semicolon: ';', Comma: ',', Period: '.',
};
const shifted: Record<string, string> = {
  '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '&': '6', "'": '7', '(': '8', ')': '9',
  '~': '0', '/': '-', '*': '+', '_': '=',
};

export class SamKeyboard implements InputService {
  readonly mouse = null;
  private readonly matrix = new Uint8Array(9).fill(255);
  private readonly holds = new Uint8Array(72);
  private readonly owners = new Map<string, number[]>();
  // Shift + '=' produces '+' on a PC. The SAM has a dedicated '+' key,
  // and Shift + '+' would produce '*'. Mask host Shift only for that chord.
  private readonly unshifted = new Set<string>();
  breakPending = false;

  scan(high: number): number {
    if (high === 255) return this.matrix[8];
    let result = high & 1 ? 255 : this.matrix[0];
    if (this.unshifted.size) result |= 1;
    for (let i = 1; i < 8; i++) if (!(high & (1 << i))) result &= this.matrix[i];
    return result;
  }

  private press(owner: string, key: string, modifier?: string): boolean {
    if (this.owners.has(owner)) return true;
    if (key === 'Pause') {
      this.breakPending = true;
      this.owners.set(owner, []);
      return true;
    }
    const id = contacts.get(key);
    if (id === undefined) return false;
    const ids = modifier ? [contacts.get(modifier)!, id] : [id];
    this.owners.set(owner, ids);
    for (const i of ids) {
      this.holds[i]++;
      this.matrix[i >> 3] &= ~(1 << (i & 7));
    }
    return true;
  }

  private release(owner: string): boolean {
    const ids = this.owners.get(owner);
    if (!ids) return false;
    for (const i of ids) if (!--this.holds[i]) this.matrix[i >> 3] |= 1 << (i & 7);
    this.unshifted.delete(owner);
    this.owners.delete(owner);
    return true;
  }

  private type(owner: string, ch: string): boolean {
    if (ch === '\n' || ch === '\r') return this.press(owner, 'Enter');
    if (/^[A-Z]$/.test(ch)) return this.press(owner, ch.toLowerCase(), 'Shift');
    if (shifted[ch]) return this.press(owner, shifted[ch], 'Shift');
    return this.press(owner, ch);
  }

  keyDown(e: HostKeyEvent): boolean {
    if (!e.code) return this.charDown(e.key);
    if (/^Numpad[0-9]$/.test(e.code)) {
      return this.press(e.code, 'F' + e.code.slice(-1));
    }
    if (e.key.length === 1 && !e.ctrl && !e.alt && this.type(e.code, e.key)) {
      if (e.shift && contacts.has(e.key) && !/[a-z]/.test(e.key)) this.unshifted.add(e.code);
      return true;
    }
    const key = e.code.replace(/^(Key|Digit)/, '').toLowerCase();
    return this.press(e.code, physical[e.code] ?? (key.length === 1 ? key : e.code));
  }

  keyUp(e: HostKeyEvent): boolean { return this.release(e.code || 'text:' + e.key); }
  charDown(char: string): boolean { return this.type('text:' + char, char); }
  charUp(char: string): void { this.release('text:' + char); }

  reset(): void {
    // A reset cancels pending text entry, leaving held physical keys down.
    for (const owner of this.owners.keys()) if (owner.startsWith('text:')) this.release(owner);
    this.breakPending = false;
  }

  releaseAll(): void {
    this.owners.clear();
    this.unshifted.clear();
    this.holds.fill(0);
    this.matrix.fill(255);
    this.breakPending = false;
  }
}
