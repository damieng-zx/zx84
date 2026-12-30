/**
 * ColecovisionControllers — the mode-muxed controller ports.
 *
 * One active-low read per player on a 0x7F idle byte. Joystick mode: bit 0
 * up, bit 1 right, bit 2 down, bit 3 left, bit 6 left fire. Keypad mode: a
 * 4-bit key code in bits 0-3 (0xF = none), bit 6 right fire. Expectations
 * follow MAME's coleco_hand_controller_device key-code table.
 */
import { describe, it, expect } from 'vitest';
import type { HostKeyEvent } from '@/machines/machine.ts';
import { ColecovisionMachine } from '@/machines/colecovision/colecovision-machine.ts';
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

// The ADAM Technical Reference's controller table: fire 3 pulls D0, D1 and D2
// low, fire 4 D0, D1 and D3, on the keypad's common. OS-7's UPDATE_SPINNER:
// with D4 low the port's count goes up if D5 is high and down if it is low.
describe('Super Action, roller and wheel controllers', () => {
  /** Run lines until a port has a step to report, as the interrupt handler does. */
  const take = (c: ColecovisionControllers): [number, number] => {
    for (let i = 0; i < 200 && !c.irq; i++) c.line();
    c.acknowledge();
    return [c.cpuRead(0) & 0x30, c.cpuRead(1) & 0x30];
  };
  const NONE = 0x30, UP = 0x20, DOWN = 0x00;

  it('Super Action: purple and blue are codes on the keypad lines', () => {
    const c = new ColecovisionControllers();
    c.setKind('super-action');
    c.setJoystick('fire3', true, 1);
    expect(c.read(1)).toBe(0x78);
    c.setJoystick('fire3', false, 1);
    c.setJoystick('fire4', true, 1);
    expect(c.read(1)).toBe(0x74);
    expect(c.read(0)).toBe(0x7F);
    c.setMode(true);
    expect(c.read(1)).toBe(0x7F);
  });

  it('with nothing plugged in, both ports read idle', () => {
    const c = new ColecovisionControllers();
    c.setKind('none');
    for (const joystick of [true, false]) {
      c.setMode(joystick);
      c.setJoystick('fire', true, 0);
      c.setJoystick('fire2', true, 1);
      c.setKeypad('5', true, 0);
      expect([c.read(0), c.read(1)]).toEqual([0x7F, 0x7F]);
    }
  });

  it('a hand controller has neither the extra buttons nor a spinner', () => {
    const c = new ColecovisionControllers();
    c.setJoystick('fire3', true, 0);
    c.turn(5, 5);
    for (let i = 0; i < 50; i++) c.line();
    expect(c.irq).toBe(false);
    expect(c.read(0)).toBe(0x7F);
  });

  // "The spinner in port #1 is working backward for the roller controller, but
  // the spinner in port #2 is working forward": x subtracts, y adds.
  it('roller: right counts port 1 down, and down counts port 2 up', () => {
    const c = new ColecovisionControllers();
    c.setKind('roller');
    c.turn(1, 0);
    expect(take(c)).toEqual([DOWN, NONE]);
    c.turn(-1, 0);
    expect(take(c)).toEqual([UP, NONE]);
    c.turn(0, 1);
    expect(take(c)).toEqual([NONE, UP]);
    c.turn(0, -1);
    expect(take(c)).toEqual([NONE, DOWN]);
  });

  it('a step reads the same in both halves, and is gone once read', () => {
    const c = new ColecovisionControllers();
    c.setKind('roller');
    c.turn(-1, 0);
    c.line();
    for (const joystick of [true, false]) {
      c.setMode(joystick);
      expect(c.read(0) & 0x30).toBe(UP);
    }
    // Seen in passing by the BIOS's poller, before the interrupt was taken.
    c.cpuRead(0);
    expect(c.irq).toBe(true);
    c.acknowledge();
    expect(c.irq).toBe(false);
    c.cpuRead(0);
    expect(c.read(0) & 0x30).toBe(NONE);
  });

  it('sends every step, one interrupt each', () => {
    const c = new ColecovisionControllers();
    c.setKind('wheel');
    c.turn(20, 0);
    let steps = 0;
    for (let line = 0; line < 400; line++) {
      c.line();
      if (c.irq) { c.acknowledge(); expect(c.cpuRead(0) & 0x30).toBe(DOWN); steps++; }
    }
    expect(steps).toBe(20);
  });

  it('a program that takes no interrupts does not get a backlog', () => {
    const c = new ColecovisionControllers();
    c.setKind('wheel');
    for (let i = 0; i < 100; i++) c.turn(10, 0);
    c.releaseAll();
    expect(c.irq).toBe(false);
    for (let i = 0; i < 300; i++) c.line();
    expect(c.irq).toBe(false);
  });

  // The wheel has port 1 and a hand controller goes in port 2.
  it('wheel: the pedal is port 1\'s left fire; the stick and keypad are in port 2', () => {
    const c = new ColecovisionControllers();
    c.setKind('wheel');
    c.setMode(true);
    c.setJoystick('fire', true, 0);
    c.setJoystick('up', true, 0);
    expect(c.read(0)).toBe(0x3F);
    expect(c.read(1)).toBe(0x7E);
    c.setMode(false);
    c.setKeypad('1', true, 0);
    expect(c.read(0)).toBe(0x7F);
    expect(c.read(1)).toBe(0x7D);
  });

  it('a held key keeps the wheel turning, and letting go stops it', () => {
    const c = new ColecovisionControllers();
    c.setKind('wheel');
    c.setMode(true);
    c.setJoystick('left', true, 0);
    c.field();
    expect(take(c)).toEqual([UP, NONE]);
    expect(c.read(0) & 0x0F).toBe(0x0F);
    c.releaseAll();
    c.field();
    for (let i = 0; i < 50; i++) c.line();
    expect(c.irq).toBe(false);
  });
});

describe('Colecovision host keys', () => {
  const press = (m: ColecovisionMachine, code: string, down = true): boolean =>
    m.services.input[down ? 'keyDown' : 'keyUp']({ code } as HostKeyEvent);

  it('the number row is controller 1\'s keypad and the numeric keypad controller 2\'s', () => {
    const m = new ColecovisionMachine('colecovision');
    const pairs: [string, string, number][] = [
      ['Digit7', 'Numpad7', 0x75], ['Minus', 'NumpadMultiply', 0x79], ['Equal', 'NumpadDivide', 0x76],
    ];
    for (const [one, two, code] of pairs) {
      expect(press(m, one)).toBe(true);
      expect([m.controllers.read(0), m.controllers.read(1)]).toEqual([code, 0x7F]);
      press(m, one, false);
      expect(press(m, two)).toBe(true);
      expect([m.controllers.read(0), m.controllers.read(1)]).toEqual([0x7F, code]);
      press(m, two, false);
    }
  });
});
