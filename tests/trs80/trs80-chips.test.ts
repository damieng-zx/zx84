/**
 * The TRS-80's `chip_state` dumps, for state set through the real ports and
 * memory-mapped registers, with expectations from the hardware manuals rather
 * than the dump code:
 *
 *  - Model I Technical Reference Handbook: OUT 0xFF bits 1-0 are the cassette
 *    output (01 positive, 10 negative), bit 2 the motor relay, bit 3 MODESEL
 *    (32 characters a line); IN 0xFF has the cassette flip-flop in bit 7,
 *    MODESEL inverted in bit 6, and bits 5-0 read 1. Stock video RAM is seven
 *    bits wide (bit 6 made by a NOR of bits 5 and 7); the lowercase
 *    modification adds the eighth chip.
 *  - Expansion Interface (26-1140): 37E0 reads the interrupt latch, bit 7 the
 *    40 Hz real-time clock and bit 6 the FD1771's INTRQ; reading 37E0 clears
 *    the clock bit. Writing 37E0 selects drives 0-3 on bits 0-3.
 *  - FD1771 / FD1793 data sheets: a master reset runs RESTORE (0x03), which
 *    ends with INTRQ set; reading the status register clears INTRQ. The 1771
 *    is single density only.
 *  - Model III Technical Reference Manual: E0 write is the INT mask (bit 2 the
 *    real-time clock), E0 read the latched interrupts, active low; the clock
 *    is vertical drive ÷ 2, 30 Hz on the 60 Hz machine, and reading EC
 *    acknowledges it. E4 write is the NMI mask (bit 7 the FDC's INTRQ, bit 6
 *    the motor time-out). EC bit 1 is the cassette motor, bit 2 32 columns,
 *    bit 3 the special symbols (rather than katakana) at 0xC0-0xFF. F4 bits
 *    0-3 select drives, bit 4 the side, bit 7 MFM.
 */

import { describe, it, expect } from 'vitest';
import { Trs80Machine } from '@/machines/trs80/trs80-machine.ts';
import type { Trs80Model } from '@/machines/trs80/models.ts';
import type { SettingsView } from '@/machines/machine.ts';

const chip = (m: Trs80Machine, name: string): string => {
  const c = m.services.debug.chips?.().find(s => s.name === name);
  if (!c) throw new Error(`no ${name} section`);
  return c.dump();
};
const names = (m: Trs80Machine): string[] => m.services.debug.chips?.().map(c => c.name) ?? [];
const out = (m: Trs80Machine, port: number, val: number): void => m.cpu.portOutHandler!(port, val);
const inp = (m: Trs80Machine, port: number): number => m.cpu.portInHandler!(port);

const view = (settings: Record<string, unknown>): SettingsView =>
  ({ get: <T>(key: string, fallback: T): T => (key in settings ? settings[key] as T : fallback) });

function machine(model: Trs80Model, settings: Record<string, unknown> = {}): Trs80Machine {
  const m = new Trs80Machine(model, null);
  m.prepare(view(settings));
  m.reset();
  return m;
}

describe('TRS-80 chip_state', () => {
  it('lists the sections each fit has', () => {
    expect(names(machine('trs80m1'))).toEqual(['video', 'cassette']);
    expect(names(machine('trs80m1', { 'trs80-expansion': true }))).toEqual(['video', 'cassette', 'ei', 'fdc']);
    expect(names(machine('trs80m3'))).toEqual(['video', 'cassette', 'board']);
    const m3 = machine('trs80m3');
    m3.setDisksFitted(true);
    expect(names(m3)).toEqual(['video', 'cassette', 'board', 'fdc']);
  });

  it('decodes the Model I\'s port 0xFF without reading it', () => {
    const m = machine('trs80m1');
    out(m, 0xFF, 0x0D);   // positive, motor, 32 columns
    const cas = chip(m, 'cassette');
    expect(cas).toContain('OUT FF 0x0D: output positive (01), motor relay on (bit 2), 32 columns on (bit 3)');
    expect(cas).toContain('IN FF would read 0x3F: flip-flop (bit 7) clear, MODESEL inverted (bit 6) 0');
    expect(chip(m, 'video')).toContain('32 × 16 characters (port FF bit 3 = 1: double width)');
    out(m, 0xFF, 0x02);
    expect(chip(m, 'cassette')).toContain('OUT FF 0x02: output negative (10), motor relay off (bit 2), 32 columns off (bit 3)');
    expect(chip(m, 'video')).toContain('64 × 16 characters');
  });

  it('says whether the Model I has the lowercase modification', () => {
    expect(chip(machine('trs80m1'), 'video')).toContain('stock 7-bit video RAM: bit 6 is NOR(bit 5, bit 7)');
    expect(chip(machine('trs80m1', { 'trs80-lowercase': true }), 'video')).toContain('lowercase modification fitted');
  });

  it('peeks the Expansion Interface latch without clearing the clock bit, which a read of 37E0 does', () => {
    const m = machine('trs80m1', { 'trs80-expansion': true });
    for (let f = 0; f < 3; f++) m.tick();   // > 25 ms: a clock tick is latched
    let ei = chip(m, 'ei');
    expect(ei).toContain('37E0 interrupt latch 0xC0: real-time clock, FDC INTRQ');
    expect(chip(m, 'ei')).toContain('37E0 interrupt latch 0xC0');
    expect(m.cpu.read8(0x37E0) & 0x80).toBe(0x80);
    ei = chip(m, 'ei');
    expect(ei).toContain('37E0 interrupt latch 0x40: FDC INTRQ');
    m.cpu.read8(0x37EC);                     // FD1771 status: clears INTRQ
    expect(chip(m, 'ei')).toContain('37E0 interrupt latch 0x00: none');
    expect(chip(m, 'ei')).toContain('INT clear');
  });

  it('shows the FD1771 after its power-up RESTORE, and the drive select', () => {
    const m = machine('trs80m1', { 'trs80-expansion': true });
    m.cpu.write8(0x37E0, 0x02);              // drive 1
    const fdc = chip(m, 'fdc');
    expect(fdc).toContain('last command 0x03 RESTORE');
    expect(fdc).toContain('selected drive 1, side 0, single (FM) density');
    expect(fdc).toContain('INTRQ set');
    expect(chip(m, 'ei')).toContain('37E0 drive select 0x02: drive :1');
  });

  it('decodes the Model III\'s masks, EC and drive select', () => {
    const m = machine('trs80m3');
    m.setDisksFitted(true);
    out(m, 0xE0, 0x04);
    out(m, 0xE4, 0x80);
    out(m, 0xEC, 0x0E);
    out(m, 0xF4, 0x81);
    const b = chip(m, 'board');
    expect(b).toContain('E0 INT mask 0x04: real-time clock');
    expect(b).toContain('real-time clock: 30.0 Hz (vertical drive ÷ 2)');
    expect(b).toContain('E4 NMI mask 0x80: FDC INTRQ on, motor time-out off');
    expect(b).toContain('EC 0x0E: cassette motor on, 32 columns on, special symbols at 0xC0-0xFF');
    expect(b).toContain('F4 drive select 0x81: drive :0, side 0');
    expect(b).toContain('double (MFM) density');
    expect(chip(m, 'fdc')).toContain('selected drive 0, side 0, double (MFM) density');
    const v = chip(m, 'video');
    expect(v).toContain('32 × 16 characters (port EC bit 2 = 1: double width)');
    expect(v).toContain('codes 0xC0-0xFF show the special symbols (port EC bit 3 = 1)');
    expect(chip(m, 'cassette')).toContain('motor on (port EC bit 1)');
  });

  it('shows the Model III clock interrupt latched until a read of EC, not cleared by a dump', () => {
    const m = machine('trs80m3');
    out(m, 0xE0, 0x04);
    for (let f = 0; f < 3; f++) m.tick();   // two fields: one clock tick
    expect(chip(m, 'board')).toContain('latched 0x04: real-time clock (E0 reads 0xFB, active low); INT asserted');
    expect(chip(m, 'board')).toContain('latched 0x04');
    expect(inp(m, 0xE0)).toBe(0xFB);
    inp(m, 0xEC);
    expect(chip(m, 'board')).toContain('latched 0x00: none (E0 reads 0xFF, active low); INT clear');
  });
});
