/**
 * The XG-1 light gun and the CX-75 light pen.
 *
 * Expected readings are other people's measurements, not this implementation's:
 *
 *   XG-1    Analog Computing 75 (August 1989), "Use Atari Lightgun in your Programs":
 *           across the 160 colour clocks of the playfield PENH starts at 90, rises to
 *           227 and starts again at about text column 34, ending near 30; down its 96
 *           pairs of lines PENV goes from 17 to 112. STICK reads 14 at rest and 15
 *           with the trigger pulled.
 *   CX-75   Atari: a white pixel at colour clock $80 gives PENH $96 to $9C; the
 *           switch takes STICK from 15 to 14.
 *   GTIA    GRACTL bit 2 latches the triggers: one that goes low reads 0 until the
 *           bit is cleared.
 *
 * The picture is all background colour: the machine runs an OS ROM that does nothing.
 */

import { describe, it, expect } from 'vitest';
import { AtariMachine } from '@/machines/atari/atari-machine.ts';
import { atariDescriptor } from '@/machines/atari/descriptor.ts';
import { Gtia } from '@/machines/atari/gtia.ts';
import type { AtariModel } from '@/machines/atari/models.ts';
import type { SettingsView } from '@/machines/machine.ts';

const WHITE = 0x0E, BLACK = 0x00;
/** AtariGraphics draws on this blue, with the pen it was sold with. */
const PAPER_BLUE = 0x74;

const PENH = 0xD40C, PENV = 0xD40D, PORTA = 0xD300, PORTB = 0xD301, PACTL = 0xD302, PBCTL = 0xD303;
const TRIG0 = 0xD010, TRIG3 = 0xD013, COLBK = 0xD01A, GRACTL = 0xD01D;

function view(values: Record<string, unknown>): SettingsView {
  return { get<T>(key: string, fallback: T): T { return (key in values ? values[key] : fallback) as T; } };
}

function machine(sensor: string, colour = WHITE, model: AtariModel = 'atari800xl', more: Record<string, unknown> = {}): AtariMachine {
  const m = new AtariMachine(model, null, 'pal');
  const rom = new Uint8Array(model === 'atari800xl' ? 0x4000 : 0x2800);
  // JMP to itself a page below the vectors, which all point at it or at an RTI.
  rom.set([0x4C, 0x00, 0xFE, 0x40], rom.length - 0x200);
  rom.set([0x03, 0xFE, 0x00, 0xFE, 0x03, 0xFE], rom.length - 6);
  const settings = view({ 'light-sensor': sensor, ...more });
  m.prepare?.(settings);
  m.services.roms.installSystemRom(rom);
  m.reset();
  m.applySettings(settings);
  m.memory.writeByte(COLBK, colour);
  // The ports as inputs, read as data.
  for (const [control, data] of model === 'atari800xl' ? [[PACTL, PORTA]] : [[PACTL, PORTA], [PBCTL, PORTB]]) {
    m.memory.writeByte(control, 0x38);
    m.memory.writeByte(data, 0x00);
    m.memory.writeByte(control, 0x3C);
  }
  m.tick();
  return m;
}

/** Point at a colour clock and scan line of the playfield (160 by 192), whose top
 *  left corner is 8 pixels into the 336 by 240 picture and 24 lines down. */
function aim(m: AtariMachine, clock: number, line: number): void {
  m.services.input.lightSensor!.aim({ x: (8 + clock * 2 + 1) / 336, y: (24 + line + 0.5) / 240 });
  m.tick();
}

const read = (m: AtariMachine, addr: number) => m.memory.readByte(addr);

describe('XG-1 light gun', () => {
  it.each([
    ['the left edge', 0, 90],
    ['the last clock of text column 33', 135, 225],
    ['the last clock before the count starts again', 137, 227],
    ['the first after it', 138, 0],
  ])('PENH at %s', (_where, clock, penh) => {
    const m = machine('xg1');
    aim(m, clock, 100);
    expect(read(m, PENH)).toBe(penh);
  });

  it('PENV runs from 17 to 112 down the playfield', () => {
    const m = machine('xg1');
    aim(m, 80, 0);
    expect(read(m, PENV)).toBe(17);
    aim(m, 80, 191);
    expect(read(m, PENV)).toBe(112);
  });

  it('PENV belongs to the line PENH ran over into', () => {
    const m = machine('xg1');
    // Two lines late already, line 101 of the playfield latches on line 135 of the
    // frame; past the right edge that is line 136, the next pair.
    aim(m, 137, 101);
    const before = read(m, PENV);
    aim(m, 138, 101);
    expect(read(m, PENV)).toBe(before + 1);
  });

  it('the trigger line is low at rest and high when pulled', () => {
    const m = machine('xg1');
    expect(read(m, PORTA)).toBe(0xFE);
    m.services.input.lightSensor!.trigger(true);
    expect(read(m, PORTA)).toBe(0xFF);
    m.services.input.lightSensor!.trigger(false);
    for (let i = 0; i < 20; i++) m.tick();
    expect(read(m, PORTA)).toBe(0xFE);
  });

  it('takes the place of the first joystick and leaves the second', () => {
    const m = machine('xg1');
    m.pressJoystick('left', true, 0);
    m.pressJoystick('fire', true, 0);
    m.pressJoystick('left', true, 1);
    expect(read(m, PORTA)).toBe(0xBE);
    expect(read(m, TRIG0)).toBe(1);
  });

  it('latches nothing on a dark screen, and keeps the last place off it', () => {
    const dark = machine('xg1', BLACK);
    aim(dark, 80, 100);
    expect([read(dark, PENH), read(dark, PENV)]).toEqual([0x00, 0xFF]);

    const m = machine('xg1');
    aim(m, 0, 0);
    m.services.input.lightSensor!.aim(null);
    m.tick();
    expect([read(m, PENH), read(m, PENV)]).toEqual([90, 17]);
  });

  it.each([
    ['none', 0, 0, 0],         // the picture is the playfield: 320 by 192
    ['small', 1, 4, 12],       // half of the 8 and 24 pixels of border
    ['normal', 2, 8, 24],
  ] as const)('points at the same place whatever border is shown (%s)', (_name, mode, left, top) => {
    const m = machine('xg1');
    m.setBorderSize(mode);
    const point = (x: number, y: number) => {
      m.services.input.lightSensor!.aim({ x: (left + x + 1) / (320 + 2 * left), y: (top + y + 0.5) / (192 + 2 * top) });
      m.tick();
      return [read(m, PENH), read(m, PENV)];
    };
    expect(point(0, 0)).toEqual([90, 17]);
    expect(point(270, 191)).toEqual([225, 112]);
  });

  it('reads the same with a VBXE fitted, whose picture has twice the pixels', () => {
    const m = machine('xg1', WHITE, 'atari800xl', { 'atari-vbxe': 'd640' });
    expect(m.vbxe).not.toBeNull();
    aim(m, 0, 0);
    expect([read(m, PENH), read(m, PENV)]).toEqual([90, 17]);
  });
});

describe('CX-75 light pen', () => {
  it('a white pixel at colour clock $80 gives PENH $96 to $9C', () => {
    const m = machine('cx75');
    aim(m, 0x80 - 48, 100);
    expect(read(m, PENH)).toBeGreaterThanOrEqual(0x96);
    expect(read(m, PENH)).toBeLessThanOrEqual(0x9C);
  });

  it('the switch is the gun\'s line the other way up', () => {
    const m = machine('cx75');
    expect(read(m, PORTA)).toBe(0xFF);
    m.services.input.lightSensor!.trigger(true);
    expect(read(m, PORTA)).toBe(0xFE);
  });

  it.each(['tv', 'uncorrected', 'xformer'])('sees AtariGraphics\' blue paper but not black (%s colours)', (palette) => {
    const m = machine('cx75', PAPER_BLUE, 'atari800xl', { 'atari-color-map': palette });
    aim(m, 80, 100);
    expect(read(m, PENV)).not.toBe(0xFF);
    const dark = machine('cx75', BLACK, 'atari800xl', { 'atari-color-map': palette });
    aim(dark, 80, 100);
    expect(read(dark, PENV)).toBe(0xFF);
  });
});

describe('the trigger line, which carries the light', () => {
  it('reads low only through the latch, until GRACTL bit 2 is cleared', () => {
    const m = machine('cx75');
    aim(m, 80, 100);
    expect(read(m, TRIG0)).toBe(1);
    m.memory.writeByte(GRACTL, 0x04);
    m.tick();
    expect(read(m, TRIG0)).toBe(0);
    m.services.input.lightSensor!.aim(null);
    m.tick();
    expect(read(m, TRIG0)).toBe(0);
    m.memory.writeByte(GRACTL, 0x00);
    expect(read(m, TRIG0)).toBe(1);
  });

  it('latches a fire button too, and only while bit 2 is set', () => {
    const g = new Gtia();
    g.setTrigger(1, true);
    g.setTrigger(1, false);
    g.writeReg(0x1D, 0x04);
    expect(g.readReg(0x11)).toBe(1);   // pressed before the bit was set
    g.setTrigger(1, true);
    g.setTrigger(1, false);
    expect(g.readReg(0x11)).toBe(0);
    expect(g.readReg(0x10)).toBe(1);   // the others are untouched
    g.writeReg(0x1D, 0x04);
    expect(g.readReg(0x11)).toBe(0);   // writing it again does not clear it
    g.writeReg(0x1D, 0x00);
    expect(g.readReg(0x11)).toBe(1);
  });

  it('latches a button already held when bit 2 is set', () => {
    const g = new Gtia();
    g.setTrigger(0, true);
    g.writeReg(0x1D, 0x04);
    g.setTrigger(0, false);
    expect(g.readReg(0x10)).toBe(0);
  });
});

describe('where it plugs in', () => {
  it('is the fourth port on the 400, whose others do not reach ANTIC', () => {
    const m = machine('xg1', WHITE, 'atari400');
    expect(read(m, PORTA)).toBe(0xFF);
    expect(read(m, PORTB)).toBe(0xEF);
    m.memory.writeByte(GRACTL, 0x04);
    aim(m, 0, 0);
    expect([read(m, PENH), read(m, PENV)]).toEqual([90, 17]);
    expect([read(m, TRIG0), read(m, TRIG3)]).toEqual([1, 0]);
    expect(atariDescriptor('atari400').ui.lightSensorTypes![0].title).toContain('port 4');
  });

  it('is nowhere on the 5200', () => {
    expect(atariDescriptor('atari5200').ui.lightSensorTypes).toBeUndefined();
    const m = new AtariMachine('atari5200', null, 'ntsc');
    expect(m.services.input.lightSensor).toBeNull();
  });
});
