/**
 * The MHT Gunstick in the joystick socket of a CPC and an MSX.
 *
 * What the bits mean comes from the games: Mike Gunner, Trigger, Guillermo Tell,
 * Space Smugglers and A-Team read keyboard line 9 on the CPC, where the joystick is,
 * and Target Plus, Mike Gunner, Solo, Guillermo Tell and Duck Hunt read PSG register
 * 14 with joystick port 1 selected on the MSX. In both, bit 1 (down) goes low with
 * light and bit 4 (fire) with the trigger.
 *
 * Each machine runs a loop that reads the byte over and over for a frame, with no
 * interrupts, so what it saw and when is known.
 */

import { describe, it, expect } from 'vitest';
import { CpcMachine } from '@/machines/cpc/cpc-machine.ts';
import { cpcDescriptor } from '@/machines/cpc/descriptor.ts';
import { MsxMachine } from '@/machines/msx/msx-machine.ts';
import type { SettingsView } from '@/machines/machine.ts';

const LIGHT = 0x02, TRIGGER = 0x10;

function view(sensor: string): SettingsView {
  return { get<T>(key: string, fallback: T): T { return (key === 'light-sensor' ? sensor : fallback) as T; } };
}

interface Rig {
  readonly m: CpcMachine | MsxMachine;
  /** Port the loop reads, and T-states in a scan line. */
  readonly port: number;
  readonly lineT: number;
  /** Lines in the picture. */
  readonly height: number;
  paint(white: boolean): void;
}

function start(m: CpcMachine | MsxMachine, port: number): void {
  [0xF3,                                   // DI
    0x01, port & 0xFF, port >> 8,          // LD BC,port
    0xED, 0x78,                            // IN A,(C)
    0x18, 0xFC,                            // JR to the IN
  ].forEach((b, i) => m.memory.writeByte(0x8100 + i, b));
  m.cpu.pc = 0x8100;
}

function cpc(sensor = 'gunstick'): Rig {
  const m = new CpcMachine('cpc6128', null);
  m.applySettings(view(sensor));
  m.reset();
  const out = (port: number, v: number) => m.cpu.portOut(port, v);
  [[0, 63], [1, 40], [2, 46], [3, 0x8E], [4, 38], [5, 0], [6, 25], [7, 30], [9, 7]].forEach(([r, v]) => {
    out(0xBC00, r);
    out(0xBD00, v);
  });
  const paint = (white: boolean) => {
    for (const pen of [0, 0x10]) {         // ink 0 and the border
      out(0x7F00, pen);
      out(0x7F00, white ? 0x4B : 0x54);    // bright white, black
    }
  };
  // PSG register 14 on the 8255's port A, keyboard line 9 on port C.
  for (const [port, v] of [[0xF700, 0x82], [0xF400, 0x0E], [0xF600, 0xC0], [0xF600, 0x00], [0xF700, 0x92], [0xF600, 0x49]]) out(port, v);
  start(m, 0xF400);
  return { m, port: 0xF400, lineT: 256, height: m.frameHeight, paint };
}

function msx(sensor = 'gunstick'): Rig {
  const m = new MsxMachine('hx-10', null);
  m.applySettings(view(sensor));
  m.reset();
  m.cpu.portOut(0xA8, 0xAA);               // RAM in every page (the HX-10's slot 2)
  const paint = (white: boolean) => {
    m.cpu.portOut(0x99, white ? 0x0F : 0x01);
    m.cpu.portOut(0x99, 0x87);             // register 7: the backdrop
  };
  m.cpu.portOut(0xA0, 15);
  m.cpu.portOut(0xA1, 0x00);               // bit 6 low: joystick port 1
  m.cpu.portOut(0xA0, 14);
  start(m, 0x00A2);
  return { m, port: 0x00A2, lineT: 228, height: m.frameHeight, paint };
}

/** Every byte the loop reads in one frame, with the line of the frame it read it on. */
function watch({ m, port, lineT }: Rig): { line: number; value: number }[] {
  const seen: { line: number; value: number }[] = [];
  const real = m.cpu.portIn;
  const from = m.cpu.tStates;
  m.cpu.portIn = (p: number) => {
    const value = real(p);
    if ((p & 0xFF00) === (port & 0xFF00) || port < 0x100) seen.push({ line: Math.floor((m.cpu.tStates - from) / lineT), value });
    return value;
  };
  m.tick();
  m.cpu.portIn = real;
  expect(seen.length).toBeGreaterThan(1000);
  return seen;
}

const aim = ({ m }: Rig, y: number) => m.services.input.lightSensor!.aim({ x: 0.5, y });
const litLines = (seen: { line: number; value: number }[]) =>
  [...new Set(seen.filter(s => (s.value & LIGHT) === 0).map(s => s.line))];

describe.each([['CPC', cpc], ['MSX', msx]] as const)('Gunstick on the %s', (_name, rig) => {
  it('pulls down low as the beam passes the aim, and lets it go again', () => {
    const r = rig();
    r.paint(true);
    aim(r, 0.5);
    r.m.tick();
    const lines = litLines(watch(r));
    expect(lines.length).toBeGreaterThanOrEqual(12);        // Target Plus wants as many
    expect(lines.length).toBeLessThan(40);
    expect(lines[lines.length - 1] - lines[0]).toBe(lines.length - 1);   // one run
  });

  it('sees light later the lower it points, line for line', () => {
    const r = rig();
    r.paint(true);
    aim(r, 0.25);
    r.m.tick();
    const high = litLines(watch(r))[0];
    aim(r, 0.75);
    r.m.tick();
    const low = litLines(watch(r))[0];
    expect(Math.abs(low - high - r.height / 2)).toBeLessThanOrEqual(1);
  });

  it('points at the same line whatever border is shown', () => {
    // The middle 192 (MSX) or 200 (CPC) lines are all there is without a border, so
    // their top is this far down the whole picture.
    const r = rig();
    r.paint(true);
    const display = r.lineT === 256 ? 200 : 192;
    aim(r, (r.height - display) / 2 / r.height + 0.5 / r.height);
    r.m.tick();
    const whole = litLines(watch(r))[0];
    r.m.setBorderSize(0);
    aim(r, 0.5 / display);
    r.m.tick();
    expect(litLines(watch(r))[0]).toBe(whole);
  });

  it('sees nothing in the dark, or pointed away', () => {
    const r = rig();
    r.paint(false);
    aim(r, 0.5);
    r.m.tick();
    expect(litLines(watch(r))).toEqual([]);
    r.paint(true);
    r.m.services.input.lightSensor!.aim(null);
    r.m.tick();
    expect(litLines(watch(r))).toEqual([]);
  });

  it('pulls fire low with the trigger, for a game that looks once in 12 frames, and not so long that it fires twice', () => {
    const r = rig();
    r.paint(false);
    const pulled = () => (watch(r)[0].value & TRIGGER) === 0;
    expect(pulled()).toBe(false);
    r.m.services.input.lightSensor!.trigger(true);
    r.m.services.input.lightSensor!.trigger(false);
    let frames = 0;
    while (frames < 50 && pulled()) frames++;
    expect(frames).toBeGreaterThanOrEqual(13);
    expect(frames).toBeLessThan(20);
  });

  it('is not there when nothing is plugged in', () => {
    const r = rig('none');
    r.paint(true);
    aim(r, 0.5);
    r.m.services.input.lightSensor!.trigger(true);
    r.m.tick();
    expect(watch(r).every(s => (s.value & (LIGHT | TRIGGER)) === (LIGHT | TRIGGER))).toBe(true);
  });
});

describe('Gunstick sockets', () => {
  it('is on keyboard line 9 alone on the CPC', () => {
    const r = cpc();
    r.m.services.input.lightSensor!.trigger(true);
    r.m.cpu.portOut(0xF600, 0x48);         // line 8
    expect(watch(r).every(s => s.value === 0xFF)).toBe(true);
  });

  it('is in port 1 alone on the MSX', () => {
    const r = msx();
    r.m.services.input.lightSensor!.trigger(true);
    r.m.cpu.portOut(0xA0, 15);
    r.m.cpu.portOut(0xA1, 0x40);           // port 2
    r.m.cpu.portOut(0xA0, 14);
    expect(watch(r).every(s => (s.value & TRIGGER) !== 0)).toBe(true);
  });

  it('is offered on every CPC with a joystick', () => {
    for (const model of ['cpc464', 'cpc6128'] as const) {
      expect(cpcDescriptor(model).ui.lightSensorTypes!.map(t => t.id)).toEqual(['gunstick']);
    }
  });
});
