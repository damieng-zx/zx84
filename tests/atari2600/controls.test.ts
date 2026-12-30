/**
 * Controllers and console switches, as a program finds them on the chips' pins.
 * The bits are those of the Stella Programmer's Guide, "PIA" and "Input Ports".
 */

import { describe, expect, it } from 'vitest';
import type { Atari2600Machine } from '@/machines/atari2600/atari2600-machine.ts';
import { boot, jmp, ORG, VBLANK } from './program.ts';

const SWCHA = 0x0280, SWCHB = 0x0282;
const INPT0 = 0x08, INPT4 = 0x0C, INPT5 = 0x0D;
const LINE = 228;

const console_ = (): Atari2600Machine => boot(jmp(ORG));
const high = (m: Atari2600Machine, reg: number): boolean => (m.tia.read(reg) & 0x80) !== 0;

describe('joysticks', () => {
  it.each([
    ['right', 0, 0x80], ['left', 0, 0x40], ['down', 0, 0x20], ['up', 0, 0x10],
    ['right', 1, 0x08], ['left', 1, 0x04], ['down', 1, 0x02], ['up', 1, 0x01],
  ] as const)('%s of player %i pulls its own line of port A low', (dir, player, bit) => {
    const m = console_();
    m.services.input.joystick!.press(dir, true, 'fixed' as never, player);
    expect(m.memory.peekByte(SWCHA)).toBe(0xFF & ~bit);
    m.services.input.joystick!.press(dir, false, 'fixed' as never, player);
    expect(m.memory.peekByte(SWCHA)).toBe(0xFF);
  });

  it('puts each button on a TIA pin, low while pressed', () => {
    const m = console_();
    m.controls.press('fire', true, 1);
    expect([high(m, INPT4), high(m, INPT5)]).toEqual([true, false]);
    m.controls.press('fire', false, 1);
    m.controls.press('fire', true, 0);
    expect([high(m, INPT4), high(m, INPT5)]).toEqual([false, true]);
  });

  it('closes its switches past half way on a gamepad stick', () => {
    const m = console_();
    m.controls.setAxis('x', -0.4, 0);
    expect(m.memory.peekByte(SWCHA)).toBe(0xFF);
    m.controls.setAxis('x', -0.9, 0);
    m.controls.setAxis('y', 1, 0);
    expect(m.memory.peekByte(SWCHA)).toBe(0xFF & ~0x60);
  });

  it('never closes the paddle pins', () => {
    const m = console_();
    m.tia.advance(400 * LINE);
    expect(high(m, INPT0)).toBe(false);
  });
});

describe('trigger latches', () => {
  it('hold a press until VBLANK D6 is turned off', () => {
    const m = console_();
    const { tia, controls } = m;
    tia.write(VBLANK, 0x40, 300);
    controls.press('fire', true, 0);
    controls.press('fire', false, 0);
    expect(high(m, INPT4)).toBe(false);
    expect(high(m, INPT5)).toBe(true);
    tia.write(VBLANK, 0x00, 600);
    expect(high(m, INPT4)).toBe(true);
  });

  it('catch a button already down as they are turned on', () => {
    const m = console_();
    m.controls.press('fire', true, 0);
    m.tia.write(VBLANK, 0x40, 300);
    m.controls.press('fire', false, 0);
    expect(high(m, INPT4)).toBe(false);
  });
});

describe('paddles', () => {
  function withPaddles(): Atari2600Machine {
    const m = console_();
    m.controls.setKind('paddles');
    return m;
  }

  it.each([[0, 0x80], [1, 0x40], [2, 0x08], [3, 0x04]])('paddle %i has its trigger on port A, bit $%i', (n, bit) => {
    const m = withPaddles();
    m.controls.setFire(n, true);
    expect(m.memory.peekByte(SWCHA)).toBe(0xFF & ~bit);
    expect([high(m, INPT4), high(m, INPT5)]).toEqual([true, true]);
  });

  /** Lines from the pins being let go to INPT0 going high. */
  function linesToCharge(m: Atari2600Machine): number {
    m.tia.write(VBLANK, 0x80, 10 * LINE);
    m.tia.write(VBLANK, 0x00, 20 * LINE);
    for (let line = 0; line <= 400; line++) {
      m.tia.advance((20 + line) * LINE);
      if (high(m, INPT0)) return line;
    }
    return Infinity;
  }

  it('charge sooner the further right they are turned', () => {
    const at = (turn: number): number => {
      const m = withPaddles();
      m.controls.setAxis('x', turn, 0);
      return linesToCharge(m);
    };
    expect(at(1)).toBe(0);
    expect(at(0)).toBe(120);
    expect(at(-1)).toBe(240);
  });

  it('stay low for as long as VBLANK D7 grounds them', () => {
    const m = withPaddles();
    m.controls.setAxis('x', 1, 0);
    m.tia.write(VBLANK, 0x80, 10 * LINE);
    m.tia.advance(500 * LINE);
    expect(high(m, INPT0)).toBe(false);
  });

  it('are turned by the mouse, in its own mode only, and stop at the end', () => {
    const m = console_();
    const { mice } = m.services.input;
    mice!.motion(100, 0, 'paddles');
    expect(m.controls.paddles[0]).toBe(0);
    mice!.setMode('paddles');
    mice!.motion(100, -100, 'paddles');
    expect(m.controls.paddles.slice(0, 2)).toEqual([0.5, -0.5]);
    mice!.motion(1000, 0, 'paddles');
    expect(m.controls.paddles[0]).toBe(1);
    mice!.button(0, true, 'paddles');
    expect(m.memory.peekByte(SWCHA)).toBe(0x7F);
    mice!.setMode('none');
    expect(m.controls.kind).toBe('joysticks');
    expect(m.memory.peekByte(SWCHA), 'and nothing is left held').toBe(0xFF);
  });
});

describe('console switches', () => {
  it('come up with nothing pressed, in colour, at difficulty B', () => {
    // D7 and D6 low (B), D3 high (colour), D1 and D0 high; D5, D4 and D2 float high.
    expect(console_().memory.peekByte(SWCHB)).toBe(0x3F);
  });

  it.each([
    ['reset', true, 0x3E], ['select', true, 0x3D], ['color', false, 0x37], ['leftA', true, 0x7F], ['rightA', true, 0xBF],
  ] as const)('%s moves its own line of port B', (which, on, port) => {
    const m = console_();
    m.controls.setSwitch(which, on);
    expect(m.memory.peekByte(SWCHB)).toBe(port);
    expect(m.controls.isOn(which)).toBe(on);
  });

  it('has Select on host key 1 and Reset on 2, and lets both go with the window', () => {
    const { controls, services: { input } } = console_();
    const key = (code: string) => ({ code, key: '' }) as never;
    expect(input.keyDown(key('Digit1'))).toBe(true);
    expect(input.keyDown(key('Digit2'))).toBe(true);
    expect(input.keyDown(key('Digit3'))).toBe(false);
    expect([controls.isOn('select'), controls.isOn('reset')]).toEqual([true, true]);
    controls.setSwitch('leftA', true);
    input.releaseAll();
    expect([controls.isOn('select'), controls.isOn('reset'), controls.isOn('leftA')]).toEqual([false, false, true]);
  });

  it('leaves the levers where they are when the console is switched off and on', () => {
    const m = console_();
    m.controls.setSwitch('color', false);
    m.reset();
    expect(m.memory.peekByte(SWCHB)).toBe(0x37);
  });
});
