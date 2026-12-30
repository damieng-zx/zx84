/**
 * The SC-3000's matrix, against the table in Charles MacDonald's SC-3000H
 * hardware notes: rows by port C, port A columns 0-7, port B bits 0-3 columns
 * 8-11, 0 for pressed, and no diodes.
 */

import { describe, expect, it } from 'vitest';
import { Sg1000Keyboard, SG_KEYS } from '@/machines/sg1000/sg1000-keyboard.ts';

const event = (code: string, key: string, shift = false) => ({ code, key, shift, ctrl: false, alt: false });
/** The columns of `row` that read as pressed. */
const pressed = (k: Sg1000Keyboard, row: number): number[] =>
  Array.from({ length: 12 }, (_, c) => c).filter(c => (k.readRow(row) & (1 << c)) === 0);

const SHIFT = SG_KEYS.shift;

describe('SC-3000 keyboard', () => {
  it('reads nothing pressed as all ones', () => {
    const k = new Sg1000Keyboard();
    for (let row = 0; row < 8; row++) expect(k.readRow(row)).toBe(0xFFF);
  });

  it.each([
    ['1', 0, 0], ['Q', 0, 1], ['Z', 0, 3], [',', 0, 5], ['K', 0, 6], ['I', 0, 7], ['8', 0, 8],
    ['0', 2, 8], ['@', 3, 7], [':', 3, 6], ['-', 3, 8], ['[', 4, 7], [']', 4, 6], ['^', 4, 8],
    ['¥', 5, 8], ['7', 6, 0], ['M', 6, 3], [' ', 1, 4],
  ])('types %s in row %i, column %i, without SHIFT', (char, row, column) => {
    const k = new Sg1000Keyboard();
    expect(k.handleEvent(event('', char), true)).toBe(true);
    expect(pressed(k, row)).toEqual([column]);
    expect(pressed(k, SHIFT[0]).includes(SHIFT[1])).toBe(false);
  });

  it.each([['!', 0, 0], ['"', 1, 0], ['\'', 6, 0], ['=', 3, 8], ['+', 2, 6], ['*', 3, 6], ['?', 2, 5],
    ['π', 3, 5], ['_', 3, 5]])(
    'types %s with SHIFT', (char, row, column) => {
      const k = new Sg1000Keyboard();
      k.handleEvent(event('', char), true);
      expect(pressed(k, row)).toContain(column);
      expect(pressed(k, SHIFT[0])).toContain(SHIFT[1]);
    });

  it('drops the host\'s Shift for a character that has no SHIFT here', () => {
    const k = new Sg1000Keyboard();
    k.handleEvent(event('ShiftLeft', 'Shift', true), true);
    expect(pressed(k, SHIFT[0])).toEqual([SHIFT[1]]);
    k.handleEvent(event('Semicolon', ':', true), true);
    expect(pressed(k, 3)).toEqual([6]);
    expect(pressed(k, SHIFT[0])).toEqual([]);
    k.handleEvent(event('Semicolon', ';', false), false);
    expect(pressed(k, 3)).toEqual([]);
  });

  it('types letters as capitals, and small with Shift', () => {
    const k = new Sg1000Keyboard();
    k.handleEvent(event('KeyA', 'a'), true);
    expect(pressed(k, 0)).toEqual([2]);
    expect(pressed(k, 6)).toEqual([]);
    k.handleEvent(event('KeyA', 'a'), false);
    k.handleEvent(event('KeyA', 'A', true), true);
    expect(pressed(k, 0)).toEqual([2]);
    expect(pressed(k, 6)).toEqual([SHIFT[1]]);
  });

  it('shows a fourth key when three make a rectangle, and none for two', () => {
    const k = new Sg1000Keyboard();
    k.setKey([0, 0], true);   // 1
    k.setKey([0, 1], true);   // Q
    expect(pressed(k, 1)).toEqual([]);
    k.setKey([1, 0], true);   // 2
    expect(pressed(k, 1)).toEqual([0, 1]);   // W, which nobody pressed
    k.setKey([0, 0], false);
    expect(pressed(k, 1)).toEqual([0]);
    expect(pressed(k, 0)).toEqual([1]);
  });

  it('carries a joystick into the keyboard the same way', () => {
    const k = new Sg1000Keyboard();
    k.setJoystick('up', true, 0);     // row 7, column 0
    k.setJoystick('fire', true, 0);   // row 7, column 4
    k.setKey([1, 4], true);           // SPACE: row 1, column 4
    expect(pressed(k, 1)).toEqual([0, 4]);
    // The console reads its joysticks straight, with nothing to join them to.
    expect(~k.readJoysticks() & 0xFFF).toBe(0b10001);
  });

  it('has both joysticks in row 7', () => {
    const k = new Sg1000Keyboard();
    const names = ['up', 'down', 'left', 'right', 'fire', 'fire2'];
    names.forEach((name, i) => {
      for (const player of [0, 1]) {
        k.setJoystick(name, true, player);
        expect(pressed(k, 7)).toEqual([player * 6 + i]);
        k.setJoystick(name, false, player);
      }
    });
  });

  it('keeps joysticks and keys apart when either is let go', () => {
    const k = new Sg1000Keyboard();
    k.setJoystick('left', true, 0);
    k.handleEvent(event('KeyQ', 'q'), true);
    k.handleEvent(event('KeyQ', 'q'), false);
    expect(pressed(k, 7)).toEqual([2]);
    k.reset();
    expect(k.readRow(7)).toBe(0xFFF);
  });
});
