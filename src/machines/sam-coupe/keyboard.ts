import type { HostKeyEvent, InputService, JoystickInput } from '@/machines/machine.ts';
import { SamMouse } from './mouse.ts';

// In column order, low five contacts on FE and the other three on F9.
export const samKeyRows = [
  ['Shift', 'z', 'x', 'c', 'v', 'F1', 'F2', 'F3'],
  ['a', 's', 'd', 'f', 'g', 'F4', 'F5', 'F6'],
  ['q', 'w', 'e', 'r', 't', 'F7', 'F8', 'F9'],
  ['1', '2', '3', '4', '5', 'Escape', 'Tab', 'CapsLock'],
  ['0', '9', '8', '7', '6', '-', '+', 'Delete'],
  ['p', 'o', 'i', 'u', 'y', '=', '"', 'F0'],
  ['Enter', 'l', 'k', 'j', 'h', ';', ':', 'Edit'],
  [' ', 'Symbol', 'm', 'n', 'b', ',', '.', 'Inv'],
  ['Control', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'],
] as const;
export type SamKey = typeof samKeyRows[number][number];
const contacts = new Map<string, number>();
samKeyRows.forEach((row, r) => row.forEach((name, c) => contacts.set(name, r * 8 + c)));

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

// The two halves of the joystick splitter share the digit contacts.
const sticks: readonly Record<string, SamKey>[] = [
  { left: '6', right: '7', down: '8', up: '9', fire: '0' },
  { left: '5', right: '4', down: '3', up: '2', fire: '1' },
];

export class SamKeyboard implements InputService {
  readonly mouse = new SamMouse();
  readonly mice = this.mouse;
  private stickMask = 0;
  get joystickActive(): boolean { return this.stickMask !== 0; }
  readonly joystick: JoystickInput = {
    press: (dir, down, _mode, player) => {
      const digit = sticks[player]?.[dir];
      if (!digit) return;
      const owner = 'stick:' + digit;
      const bit = 1 << Number(digit);
      if (down) {
        this.press(owner, digit);
        this.stickMask |= bit;
      } else {
        this.release(owner);
        this.stickMask &= ~bit;
      }
    },
  };

  private readonly matrix = new Uint8Array(9).fill(255);
  readonly keyMatrix = {
    rows: this.matrix,
    setKey: (row: number, bit: number, down: boolean) => {
      const key = samKeyRows[row]?.[bit];
      if (!key) return;
      const owner = 'screen:' + key;
      if (down) this.press(owner, key);
      else this.release(owner);
    },
  };
  private readonly holds = new Uint8Array(72);
  private readonly owners = new Map<string, number[]>();
  // Shift + '=' produces '+' on a PC. The SAM has a dedicated '+' key,
  // and Shift + '+' would produce '*'. Mask host Shift only for that chord.
  private readonly unshifted = new Set<string>();
  breakPending = false;
  private bootFrame = -1;

  armDiskBoot(): void {
    this.cancelDiskBoot();
    this.bootFrame = 0;
  }

  cancelDiskBoot(): void {
    this.release('disk-boot');
    this.bootFrame = -1;
  }

  // The RAM test takes longer on 512K. Wait for four consecutive frames
  // of keyboard scans, then dismiss the bars and let BASIC initialise.
  // Count emulated frames so turbo and pauses preserve the key timings.
  advanceDiskBoot(scanned: boolean): void {
    if (this.bootFrame < 0) return;
    if (this.bootFrame < 4 && !scanned) {
      this.bootFrame = 0;
      return;
    }
    switch (++this.bootFrame) {
      case 4: this.press('disk-boot', ' '); break;
      case 8: this.release('disk-boot'); break;
      case 24: this.press('disk-boot', 'F9'); break;
      case 28: this.cancelDiskBoot(); break;
    }
  }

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
    this.cancelDiskBoot();
    // A reset cancels pending text entry, leaving held physical keys down.
    for (const owner of this.owners.keys()) if (owner.startsWith('text:')) this.release(owner);
    this.breakPending = false;
  }

  releaseAll(): void {
    this.stickMask = 0;
    this.mouse.releaseButtons();
    this.bootFrame = -1;
    this.owners.clear();
    this.unshifted.clear();
    this.holds.fill(0);
    this.matrix.fill(255);
    this.breakPending = false;
  }
}
