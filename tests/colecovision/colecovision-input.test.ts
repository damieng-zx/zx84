/**
 * ColecovisionControllers — the mode-muxed controller ports.
 *
 * One active-low read per player on a 0x7F idle byte. Joystick mode: bit 0
 * up, bit 1 right, bit 2 down, bit 3 left, bit 6 left fire. Keypad mode: a
 * 4-bit key code in bits 0-3 (0xF = none), bit 6 right fire. Expectations
 * follow MAME's coleco_hand_controller_device key-code table.
 */
import { describe, it, expect } from 'vitest';
import { ColecovisionControllers, type KeypadKey } from '@/machines/colecovision/colecovision-input.ts';

describe('ColecovisionControllers', () => {
  it('reads 0x7F for both players when nothing is held, in either mode', () => {
    const c = new ColecovisionControllers();
    for (const joystick of [false, true]) {
      c.setMode(joystick);
      expect(c.read(0)).toBe(0x7F);
      expect(c.read(1)).toBe(0x7F);
    }
  });

  it('joystick mode: directions on bits 0-3, active-low', () => {
    const c = new ColecovisionControllers();
    c.setMode(true);
    c.setJoystick('up', true, 0);
    expect(c.read(0)).toBe(0x7E);
    c.setJoystick('up', false, 0);
    c.setJoystick('right', true, 0);
    expect(c.read(0)).toBe(0x7D);
    c.setJoystick('down', true, 0);
    c.setJoystick('left', true, 0);
    expect(c.read(0)).toBe(0x71);
  });

  it('joystick mode: left fire is bit 6; right fire does not appear', () => {
    const c = new ColecovisionControllers();
    c.setMode(true);
    c.setJoystick('fire', true, 0);
    expect(c.read(0)).toBe(0x3F);
    c.setJoystick('fire', false, 0);
    c.setJoystick('fire2', true, 0);
    expect(c.read(0)).toBe(0x7F);
  });

  it('keypad mode: each key reads its 4-bit code', () => {
    const codes: Record<string, number> = {
      '0': 0x0A, '1': 0x0D, '2': 0x07, '3': 0x0C, '4': 0x02, '5': 0x03,
      '6': 0x0E, '7': 0x05, '8': 0x01, '9': 0x0B, '*': 0x09, '#': 0x06,
    };
    const c = new ColecovisionControllers();
    c.setMode(false);
    for (const [key, code] of Object.entries(codes) as [KeypadKey, number][]) {
      c.setKeypad(key, true, 0);
      expect(c.read(0)).toBe(0x70 | code);
      c.setKeypad(key, false, 0);
    }
    expect(c.read(0)).toBe(0x7F);
  });

  it('keypad mode: right fire is bit 6; left fire does not appear', () => {
    const c = new ColecovisionControllers();
    c.setMode(false);
    c.setJoystick('fire2', true, 0);
    expect(c.read(0)).toBe(0x3F);
    c.setJoystick('fire2', false, 0);
    c.setJoystick('fire', true, 0);
    expect(c.read(0)).toBe(0x7F);
  });

  it('keypad mode: two held keys AND their codes', () => {
    const c = new ColecovisionControllers();
    c.setMode(false);
    c.setKeypad('1', true, 0);       // 0x0D
    c.setKeypad('2', true, 0);       // 0x07
    expect(c.read(0)).toBe(0x75);
  });

  it('the players read independently', () => {
    const c = new ColecovisionControllers();
    c.setMode(true);
    c.setJoystick('left', true, 1);
    expect(c.read(0)).toBe(0x7F);
    expect(c.read(1)).toBe(0x77);
    c.setMode(false);
    c.setKeypad('5', true, 0);
    expect(c.read(0)).toBe(0x73);
    expect(c.read(1)).toBe(0x7F);
  });

  it('the mode select muxes which half of the controller is visible', () => {
    const c = new ColecovisionControllers();
    c.setJoystick('up', true, 0);
    c.setKeypad('8', true, 0);
    c.setMode(true);
    expect(c.read(0)).toBe(0x7E);    // joystick only
    c.setMode(false);
    expect(c.read(0)).toBe(0x71);    // keypad only ('8' = 0x01)
  });

  it('unknown joystick words are ignored', () => {
    const c = new ColecovisionControllers();
    c.setJoystick('turbo', true, 0);
    expect(c.read(0)).toBe(0x7F);
    c.setMode(true);
    expect(c.read(0)).toBe(0x7F);
    expect(c.active).toBe(false);
  });

  it('reset releases everything and returns to keypad mode', () => {
    const c = new ColecovisionControllers();
    c.setJoystick('up', true, 0);
    c.setKeypad('2', true, 1);
    c.setMode(true);
    c.reset();
    expect(c.active).toBe(false);
    c.setKeypad('9', true, 0);
    expect(c.read(0)).toBe(0x7B);    // keypad mode: '9' = 0x0B
  });

  it('active reflects any held input of any kind', () => {
    const c = new ColecovisionControllers();
    expect(c.active).toBe(false);
    c.setJoystick('fire', true, 1);
    expect(c.active).toBe(true);
    c.setJoystick('fire', false, 1);
    c.setKeypad('9', true, 0);
    expect(c.active).toBe(true);
  });
});
