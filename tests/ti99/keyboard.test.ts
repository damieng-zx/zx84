/** The keyboard matrix, from the TI-99/4A's key arrangement: columns picked by
 *  the TMS9901, rows 0-7 on INT3-INT10. */

import { beforeEach, describe, expect, it } from 'vitest';
import { Ti99Keyboard } from '@/machines/ti99/ti99-keyboard.ts';

const FCTN = '0.4', SHIFT = '0.5', CTRL = '0.6';
let kb: Ti99Keyboard;

function closed(): string[] {
  const out: string[] = [];
  for (let c = 0; c < 8; c++) for (let r = 0; r < 8; r++) if (kb.lowRows(c, false) & (1 << r)) out.push(`${c}.${r}`);
  return out;
}
const settle = (): void => { kb.frame(); kb.frame(); };
const host = (code: string, key = code, mods: { shift?: boolean; ctrl?: boolean; alt?: boolean } = {}) =>
  ({ code, key, shift: false, ctrl: false, alt: false, ...mods });
/** What is down while the keys that type `char` are held. */
function typing(char: string): string[] {
  expect(kb.charDown(char)).toBe(true);
  settle();
  const down = closed();
  kb.charUp(char);
  settle();
  expect(closed()).toEqual([]);
  return down;
}

beforeEach(() => { kb = new Ti99Keyboard(); });

describe('typed characters', () => {
  it.each([
    ['a', ['5.5']], ['A', [SHIFT, '5.5']], ['5', ['4.4']], ['%', [SHIFT, '4.4']],
    ['=', ['0.0']], ['+', ['0.0', SHIFT]], ['/', ['5.0']], ['-', [SHIFT, '5.0']],
    ['"', [FCTN, '5.2']], ["'", [FCTN, '1.2']], ['[', [FCTN, '3.6']], ['?', [FCTN, '2.2']],
    [' ', ['0.1']], ['\n', ['0.2']],
  ] as const)('%j', (char, keys) => { expect(typing(char)).toEqual(keys); });

  it('has a key for every printable ASCII character, and none for others', () => {
    for (let c = 0x20; c < 0x7F; c++) expect(typing(String.fromCharCode(c)).length).toBeGreaterThan(0);
    expect(kb.charDown('£')).toBe(false);
  });
});

describe('host keys', () => {
  it('a symbol on the host\'s SHIFT that the TI has on FCTN does not press SHIFT', () => {
    kb.keyDown(host('ShiftLeft', 'Shift', { shift: true }));
    expect(closed()).toEqual([SHIFT]);
    kb.keyDown(host('Digit2', '"', { shift: true }));
    settle();
    expect(closed()).toEqual([FCTN, '5.2']);
  });

  it('a key whose SHIFT was let go first comes up again', () => {
    kb.keyDown(host('ShiftLeft', 'Shift', { shift: true }));
    kb.keyDown(host('Digit8', '*', { shift: true }));
    kb.keyUp(host('ShiftLeft', 'Shift'));
    kb.keyUp(host('Digit8', '8'));
    settle();
    expect(closed()).toEqual([]);
  });

  it('Alt is FCTN and Control is CTRL, with the key taken by its position', () => {
    kb.keyDown(host('AltLeft', 'Alt', { alt: true }));
    kb.keyDown(host('KeyP', 'π', { alt: true }));
    settle();
    expect(closed()).toEqual([FCTN, '5.2']);
    kb.releaseAll();
    settle();
    kb.keyDown(host('ControlLeft', 'Control', { ctrl: true }));
    kb.keyDown(host('KeyC', 'c', { ctrl: true }));
    settle();
    expect(closed()).toEqual([CTRL, '2.7']);
  });

  it('Alt Gr types the character it makes', () => {
    kb.keyDown(host('ControlLeft', 'Control', { ctrl: true }));
    kb.keyDown(host('AltRight', 'AltGraph', { ctrl: true, alt: true }));
    kb.keyDown(host('Digit8', '[', { ctrl: true, alt: true }));
    settle();
    expect(closed()).toEqual([FCTN, '3.6']);
  });

  it.each([
    ['ArrowUp', '2.6'], ['ArrowLeft', '1.5'], ['ArrowRight', '2.5'], ['ArrowDown', '1.7'],
    ['Backspace', '1.5'], ['Delete', '5.4'], ['Insert', '1.4'], ['Escape', '3.4'],
  ])('%s is FCTN with its key', (code, key) => {
    kb.keyDown(host(code));
    settle();
    expect(closed()).toEqual([FCTN, key].sort());
  });

  it('leaves alone what the TI has no key for', () => {
    expect(kb.keyDown(host('F5'))).toBe(false);
    expect(kb.keyDown(host('Digit3', '£'))).toBe(true);   // the key is still 3
  });
});

describe('the order keys close in', () => {
  it('SHIFT, FCTN and CTRL go down a frame before the key', () => {
    kb.charDown('"');
    expect(closed()).toEqual([FCTN]);
    kb.frame();
    expect(closed()).toEqual([FCTN, '5.2']);
  });

  it('and come up after it', () => {
    kb.charDown('"');
    settle();
    kb.charUp('"');
    expect(closed()).toEqual([FCTN]);
    kb.frame();
    expect(closed()).toEqual([]);
  });

  it('a key that needs none of them closes at once', () => {
    kb.charDown('a');
    expect(closed()).toEqual(['5.5']);
  });
});

describe('ALPHA LOCK', () => {
  it('pulls row 4 low in any column, only while it is read', () => {
    kb.keyDown(host('CapsLock'));
    kb.keyUp(host('CapsLock'));
    expect(kb.lowRows(0, false)).toBe(0);
    expect([0, 3, 7].map(c => kb.lowRows(c, true))).toEqual([0x10, 0x10, 0x10]);
    kb.releaseAll();
    expect(kb.lowRows(0, true)).toBe(0x10);
    kb.keyDown(host('CapsLock'));
    expect(kb.lowRows(0, true)).toBe(0);
  });
});
