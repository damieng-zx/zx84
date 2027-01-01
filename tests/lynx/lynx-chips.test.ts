/**
 * The Lynx's `chip_state` dumps for state set through the real ports, with
 * the expectations worked out from the hardware docs rather than the dump
 * code:
 *
 *  - I/O map (docs/machines/camputers-lynx.md, MAME's camplynx.cpp): 6845 at
 *    &86 (select) / &87 (data); bank port &7F on the 48K/96K, &82 on the
 *    128K; port &80 b1 the cassette motor (b3 on the 128K), b4 the alternate
 *    green plane; &84 the DAC, whose latch holds D0-D5 only (D6/D7 not
 *    connected, Camputers' circuit diagrams); &58 d0-d1 drive, d2 side,
 *    d3 motor, d4 RAM over the DOS ROM.
 *  - 48K/96K bank port: bits 0, 4 and 5 are active low; bit 0 enables writes
 *    to user RAM, bit 1 to the blue/red pair, bit 4 puts ROM in the bottom
 *    24K, bit 5 reads user RAM above it. So &00 (reset) reads ROM in &0000-
 *    &5FFF and RAM from &6000, writing RAM only; &02 adds the blue/red pair to
 *    the writes. Port &80 b2 vetoes writes to that pair and, with b3 clear,
 *    makes a video read see the green pair.
 *  - 128K bank port: bits 7, 3 and 2 are active low; b7 user RAM writes,
 *    b3 ROM in the bottom 24K, b2 user RAM reads, so &00 is the same map.
 *  - Video (lynx-video.ts after MAME): each character cell is a byte per plane
 *    at (MA << 2), so a display start of &0010 begins &0040 into the planes;
 *    R1 32 cells × 8 pixels and R6 62 rows × R9+1 = 4 lines give 256×248.
 */

import { describe, it, expect } from 'vitest';
import { LynxMachine } from '@/machines/lynx/lynx-machine.ts';
import type { LynxModel } from '@/machines/lynx/models.ts';
import type { SettingsView } from '@/machines/machine.ts';

function machine(model: LynxModel = 'lynx48'): LynxMachine {
  const m = new LynxMachine(model, null);
  m.loadROM(new Uint8Array(0x8000));
  m.reset();
  return m;
}
const names = (m: LynxMachine): string[] => m.services.debug.chips?.().map(c => c.name) ?? [];
const chip = (m: LynxMachine, name: string): string => {
  const c = m.services.debug.chips?.().find(s => s.name === name);
  if (!c) throw new Error(`no ${name} section`);
  return c.dump();
};
const crtc = (m: LynxMachine, reg: number, val: number): void => { m.cpu.portOut(0x86, reg); m.cpu.portOut(0x87, val); };
const view = (values: Record<string, unknown>): SettingsView => ({
  get<T>(key: string, fallback: T): T { return (key in values ? values[key] : fallback) as T; },
});

describe('Lynx chip_state', () => {
  it('lists the FD1793 on the 96K and 128K, and not once the interface is removed', () => {
    expect(names(machine('lynx48'))).toEqual(['crtc', 'video', 'sound']);
    expect(names(machine('lynx96'))).toEqual(['crtc', 'video', 'sound', 'fdc']);
    expect(names(machine('lynx128'))).toEqual(['crtc', 'video', 'sound', 'fdc']);
    const m = machine('lynx96');
    m.applySettings(view({ 'lynx-fdc': false }));
    expect(names(m)).toEqual(['crtc', 'video', 'sound']);
  });

  it('decodes the 6845 and the screen it makes of the planes', () => {
    const m = machine();
    crtc(m, 1, 32); crtc(m, 6, 62); crtc(m, 9, 3); crtc(m, 12, 0x00); crtc(m, 13, 0x10);
    expect(chip(m, 'crtc')).toMatch(/R1\s+horizontal displayed\s+&20\s+32 characters/);
    expect(chip(m, 'video')).toContain('screen: 256×248 pixels in 8 colours, 32 bytes a line, starting at plane offset &0040');
  });

  it('decodes the 48K bank port and port &80', () => {
    const m = machine();
    let video = chip(m, 'video');
    expect(video).toContain('bank port &7F &00, port &80 &00');
    // Its 16K of program RAM: A14 picks the half, so 0x6000 is the second.
    expect(video).toMatch(/&0000 ROM 0\s+&2000 ROM 1\s+&4000 ROM 2\s+&6000 RAM 1\s+&8000 RAM 0/);
    expect(video).toContain('a store lands in RAM\n');
    m.cpu.portOut(0x7F, 0x02);
    expect(chip(m, 'video')).toContain('a store lands in RAM and blue/red');
    m.cpu.portOut(0x80, 0x14);
    video = chip(m, 'video');
    expect(video).toContain('a store lands in RAM\n');
    expect(video).toContain('blue/red writes vetoed (b2), green writes allowed (b3); a video read sees the green pair');
    expect(video).toContain('colour planes shown: red, blue and alt green');
  });

  it('decodes the 128K bank port', () => {
    const video = chip(machine('lynx128'), 'video');
    expect(video).toContain('bank port &82 &00');
    expect(video).toMatch(/&0000 ROM 0\s+&2000 ROM 1\s+&4000 ROM 2\s+&6000 RAM 3/);
    expect(video).toContain('&E000 DOS ROM');
  });

  it('shows the DAC holding only D0-D5, and the motor bit per board', () => {
    const m = machine();
    m.cpu.portOut(0x84, 0xEA);
    let sound = chip(m, 'sound');
    expect(sound).toContain('DAC latch &2A: level 42 of 63');
    expect(sound).toContain('cassette motor off (port &80 b1)');
    m.cpu.portOut(0x80, 0x02);
    expect(chip(m, 'sound')).toContain('cassette motor on (port &80 b1)');
    const m128 = machine('lynx128');
    m128.cpu.portOut(0x80, 0x08);
    sound = chip(m128, 'sound');
    expect(sound).toContain('cassette motor on (port &80 b3)');
    expect(sound).toContain('cassette input on port &82 b2');
  });

  it('decodes the drive latch and pages RAM over the DOS ROM', () => {
    const m = machine('lynx96');
    expect(chip(m, 'video')).toContain('&E000 DOS ROM');
    m.cpu.portOut(0x58, 0x1D);   // drive 1, side 1, motor, RAM over DOS
    const fdc = chip(m, 'fdc');
    expect(fdc).toContain('port &58 latch &1D: drive B, side 1, motor on, RAM at &E000');
    expect(fdc).toContain('selected drive B, side 1');
    expect(chip(m, 'video')).toContain('&E000 RAM 7');
  });

  it('reads nothing through the ports: a second dump matches the first', () => {
    const m = machine('lynx96');
    m.cpu.portOut(0x80, 0x02);   // motor on: the cassette input would be sampled by a port read
    const before = { ...m.activity };
    const first = m.services.debug.chips?.().map(c => c.dump());
    const second = m.services.debug.chips?.().map(c => c.dump());
    expect(second).toEqual(first);
    expect(m.activity).toEqual(before);
  });
});
