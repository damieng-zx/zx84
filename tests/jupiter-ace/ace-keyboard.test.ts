/**
 * AceKeyboard — the 8×5 half-row matrix (checked against the ROM in ace-keyboard-rom.test.ts).
 *
 * Rows are selected by active-low bits of the port high byte; keys are
 * active-low. Expected bit patterns are worked out from the matrix:
 *   row 0: SHIFT(0) SYM(1) Z(2) X(3) C(4)
 *   row 1: A S D F G   ·   row 3: 1 2 3 4 5   ·   row 5: P O I U Y
 */

import { describe, it, expect } from 'vitest';
import { AceKeyboard } from '@/machines/jupiter-ace/keyboard.ts';

describe('AceKeyboard — matrix readout', () => {
  it('reads 0x1F with all keys released (bits 5-7 excluded)', () => {
    const kb = new AceKeyboard();
    expect(kb.readHalfRows(0xFE)).toBe(0x1F);
    expect(kb.readHalfRows(0xFF)).toBe(0x1F); // no row selected
  });

  it('Z presses row 0 bit 2 (0x1B in the 5-bit readout)', () => {
    const kb = new AceKeyboard();
    expect(kb.handleKeyEvent('KeyZ', true)).toBe(true);
    expect(kb.readHalfRows(0xFE)).toBe(0x1B);
  });

  it('two keys on one row AND together (Z + X → 0x13)', () => {
    const kb = new AceKeyboard();
    kb.handleKeyEvent('KeyZ', true);
    kb.handleKeyEvent('KeyX', true);
    expect(kb.readHalfRows(0xFE)).toBe(0x13);
  });

  it('keys on different rows AND together when both rows are selected', () => {
    const kb = new AceKeyboard();
    kb.handleKeyEvent('KeyZ', true); // row 0, bit 2 → 0x1B
    kb.handleKeyEvent('KeyA', true); // row 1, bit 0 → 0x1E
    // 0xFC selects rows 0 and 1: 0x1B & 0x1E = 0x1A
    expect(kb.readHalfRows(0xFC)).toBe(0x1A);
  });

  it('release restores the row byte', () => {
    const kb = new AceKeyboard();
    kb.handleKeyEvent('KeyA', true);
    kb.handleKeyEvent('KeyA', false);
    expect(kb.readHalfRows(0xFD)).toBe(0x1F);
  });

  it('an unmapped key code reports false and presses nothing', () => {
    const kb = new AceKeyboard();
    expect(kb.handleKeyEvent('F9', true)).toBe(false);
    expect(kb.readHalfRows(0xFE)).toBe(0x1F);
  });
});

describe('AceKeyboard — combos', () => {
  it('ArrowLeft is SHIFT + 5, with the modifier pressed first', () => {
    const kb = new AceKeyboard();
    kb.handleKeyEvent('ArrowLeft', true);
    // The deferred key lands on processPending() (called once per frame).
    kb.processPending();
    // SHIFT: row 0 bit 0 low → 0x1E.
    expect(kb.readHalfRows(0xFE)).toBe(0x1E);
    // 5: row 3 bit 4 low → 0x0F.
    expect(kb.readHalfRows(0xF7)).toBe(0x0F);
  });

  it('ArrowUp is SHIFT + 6 and ArrowDown SHIFT + 7 (the Ace reverses the Spectrum)', () => {
    // Booting the ROM, SHIFT+6 moves the input cursor up a line and SHIFT+7
    // down: its SHIFT decode table (0x039E) gives 6 -> 0x07, 7 -> 0x09.
    const up = new AceKeyboard();
    up.handleKeyEvent('ArrowUp', true);
    up.processPending();
    expect(up.readHalfRows(0xFE)).toBe(0x1E);
    expect(up.readHalfRows(0xEF)).toBe(0x0F); // 6: row 4 bit 4
    const down = new AceKeyboard();
    down.handleKeyEvent('ArrowDown', true);
    down.processPending();
    expect(down.readHalfRows(0xFE)).toBe(0x1E);
    expect(down.readHalfRows(0xEF)).toBe(0x17); // 7: row 4 bit 3
  });

  it('releasing the combo releases both keys', () => {
    const kb = new AceKeyboard();
    kb.handleKeyEvent('ArrowLeft', true);
    kb.processPending();
    kb.handleKeyEvent('ArrowLeft', false);
    kb.processPending();
    expect(kb.readHalfRows(0xFE)).toBe(0x1F);
    expect(kb.readHalfRows(0xF7)).toBe(0x1F);
  });

  it('ShiftRight is the dedicated SYMBOL SHIFT key (row 0, bit 1)', () => {
    const kb = new AceKeyboard();
    kb.handleKeyEvent('ShiftRight', true);
    expect(kb.readHalfRows(0xFE)).toBe(0x1D);
  });
});

describe('AceKeyboard — symbol characters', () => {
  it("';' is SYMBOL SHIFT + O (rows 0 and 5, bit 1 each)", () => {
    const kb = new AceKeyboard();
    kb.handleKeyEvent('Semicolon', true, ';');
    expect(kb.readHalfRows(0xFE)).toBe(0x1D); // SYM: row 0 bit 1
    expect(kb.readHalfRows(0xDF)).toBe(0x1D); // O:  row 5 bit 1
  });

  it("'.' is SYMBOL SHIFT + M", () => {
    const kb = new AceKeyboard();
    kb.handleKeyEvent('Period', true, '.');
    expect(kb.readHalfRows(0xFE)).toBe(0x1D);
    expect(kb.readHalfRows(0x7F)).toBe(0x1D); // M: row 7 bit 1
  });

  // ROM SYMBOL SHIFT table (0x03C6): each of these is SYM + the key shown.
  // SHIFT + those keys is DELETE LINE, CAPS LOCK, … — never the symbol.
  const SYMBOLS: [string, number, number][] = [
    ['!', 0xF7, 0x1E], ['@', 0xF7, 0x1D], ['#', 0xF7, 0x1B], ['$', 0xF7, 0x17], ['%', 0xF7, 0x0F],
    ['_', 0xEF, 0x1E], [')', 0xEF, 0x1D], ['(', 0xEF, 0x1B], ["'", 0xEF, 0x17], ['&', 0xEF, 0x0F],
    ['"', 0xDF, 0x1E],
  ];
  for (const [ch, half, bits] of SYMBOLS) {
    it(`'${ch}' from a non-digit host key is SYMBOL SHIFT + its key, with host Shift suppressed`, () => {
      const kb = new AceKeyboard();
      kb.handleKeyEvent('ShiftLeft', true);        // e.g. US Shift+' for '"'
      kb.handleKeyEvent('Quote', true, ch);
      expect(kb.readHalfRows(0xFE)).toBe(0x1D);   // SYM only — SHIFT released
      expect(kb.readHalfRows(half)).toBe(bits);
    });
  }

  it("Shift+digit types the Ace's shifted character (SHIFT + key, not a symbol combo)", () => {
    const kb = new AceKeyboard();
    // With Shift held, host '!' (Shift+1) must reach the Ace as CS + 1 — the
    // digit key must NOT be intercepted as a symbol combo.
    kb.handleKeyEvent('ShiftLeft', true);
    kb.handleKeyEvent('Digit1', true, '!');
    // SHIFT: row 0 bit 0 low → 0x1E; 1: row 3 bit 0 low → 0x1E.
    // (The CHAR_MAP path would have pressed SYMBOL SHIFT bit 1 instead → 0x1D.)
    expect(kb.readHalfRows(0xFE)).toBe(0x1E);
    expect(kb.readHalfRows(0xF7)).toBe(0x1E);
  });
});

describe('AceKeyboard: typing a character', () => {
  // [character, row select, readout]: SHIFT is row 0 bit 0 and SYMBOL SHIFT row 0
  // bit 1, each with the key's own bit low.
  it.each([
    ['a', [[0xFD, 0x1E], [0xFE, 0x1F]]],
    ['A', [[0xFD, 0x1E], [0xFE, 0x1E]]],
    ['z', [[0xFE, 0x1B]]],
    ['Z', [[0xFE, 0x1A]]],
    [':', [[0xFE, 0x19]]],                  // SYMBOL SHIFT + Z
    ['"', [[0xDF, 0x1E], [0xFE, 0x1D]]],    // SYMBOL SHIFT + P
    ['5', [[0xF7, 0x0F], [0xFE, 0x1F]]],
    [' ', [[0x7F, 0x1E], [0xFE, 0x1F]]],    // not BREAK, which is SHIFT + SPACE
    ['\n', [[0xBF, 0x1E], [0xFE, 0x1F]]],
  ] as const)('%j', (char, rows) => {
    const kb = new AceKeyboard();
    expect(kb.charDown(char)).toBe(true);
    for (const [select, value] of rows) expect(kb.readHalfRows(select), select.toString(16)).toBe(value);
    kb.charUp(char);
    expect(kb.readHalfRows(0x00)).toBe(0x1F);
  });

  it('is released by one release however often it was pressed', () => {
    const kb = new AceKeyboard();
    for (let frame = 0; frame < 5; frame++) kb.charDown('V');
    kb.charUp('V');
    expect(kb.readHalfRows(0x00)).toBe(0x1F);
  });

  it('has no key for a character the Ace does not have', () => {
    const kb = new AceKeyboard();
    expect(kb.charDown('é')).toBe(false);
    expect(kb.readHalfRows(0x00)).toBe(0x1F);
  });
});
