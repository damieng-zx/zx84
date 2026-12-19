/**
 * The ZX80's and ZX81's `chip_state` dumps, for state set through the real
 * ports and memory, with expectations from the hardware documentation rather
 * than the dump code:
 *
 *  - Port 0xFE (Nocash's ZX80/ZX81 hardware specs, Wilf Rigter's ZX81 video
 *    notes, and the ROM's own OUT (0xFE)/OUT (0xFD) around its display
 *    routine): OUT (0xFE) turns the NMI generator on and OUT
 *    (0xFD) turns it off; an IN from an even port starts vertical sync (on the
 *    ZX81 only while the NMI generator is off) and any OUT ends it. The cassette
 *    output is low for as long as vertical sync lasts. IN bit 6 is the 50/60 Hz
 *    strap: 1 on the British 50 Hz machine, 0 on the American TS1000.
 *  - D_FILE is the system variable at 16396 (0x400C) on both machines (the
 *    ZX81 manual's system-variable chapter; the ZX80's table puts it there too).
 *  - The ZX80 has no NMI generator: its display is drawn by the CPU running the
 *    display routine.
 *  - ZON X-81: an AY-3-8912 at 3.25 MHz / 2 = 1.625 MHz on port 0xCF (register)
 *    and 0x0F (data); a tone period of 254 is 1.625 MHz / (16 · 254) = 399.9 Hz.
 *  - Chroma 81 (its Technical Description): port 0x7FEF is %00EMIGRB, E colour
 *    on, M attribute-file mode, IGRB the border; 0x3A is colour on, attribute
 *    mode, border bright red.
 *  - ZX Printer (port 0xFB, printer manual): OUT bit 2 low runs the motor, high
 *    stops it, bit 7 powers the stylus, bit 1 is the slow speed.
 *  - The printer, Chroma 81 and graphics boards only work with the ZX81; the
 *    ZON X-81 fits either machine.
 */

import { describe, it, expect } from 'vitest';
import { Zx8xMachine } from '@/machines/zx8x/zx8x-machine.ts';
import type { Zx8xModel } from '@/machines/zx8x/models.ts';

function machine(model: Zx8xModel = 'zx81', settings: Record<string, boolean> = {}): Zx8xMachine {
  const m = new Zx8xMachine(model);
  m.prepare({ get: <T>(key: string, fallback: T): T => (key in settings ? settings[key] as T : fallback) });
  m.loadROM(new Uint8Array(model === 'zx80' ? 0x1000 : 0x2000));
  m.reset();
  return m;
}
const chip = (m: Zx8xMachine, name: string): string => {
  const c = m.services.debug.chips?.().find(s => s.name === name);
  if (!c) throw new Error(`no ${name} section`);
  return c.dump();
};
const names = (m: Zx8xMachine): string[] => m.services.debug.chips?.().map(c => c.name) ?? [];
const ALL = { 'zx8x-zonx': true, 'zx81-zx-printer': true, 'zx81-chroma81': true };

describe('ZX80/ZX81 chip_state', () => {
  it('lists the ULA, then the add-ons that are fitted and that the model takes', () => {
    expect(names(machine('zx81'))).toEqual(['ula']);
    expect(names(machine('zx81', ALL))).toEqual(['ula', 'psg', 'printer', 'chroma']);
    // The printer and Chroma 81 are ZX81-only; the ZON X-81 fits the ZX80 too.
    expect(names(machine('zx80', ALL))).toEqual(['ula', 'psg']);
  });

  it('turns the NMI generator on with OUT 0xFE and off with OUT 0xFD', () => {
    const m = machine('zx81');
    expect(chip(m, 'ula')).toContain('NMI generator off');
    m.cpu.portOut(0xFE, 0x00);
    expect(chip(m, 'ula')).toContain('NMI generator on (OUT 0xFE)');
    m.cpu.portOut(0xFD, 0x00);
    expect(chip(m, 'ula')).toContain('NMI generator off (OUT 0xFD)');
  });

  it('shows vertical sync started by IN and ended by OUT, with MIC low during it', () => {
    const m = machine('zx81');
    m.cpu.portIn(0xFEFE);
    let d = chip(m, 'ula');
    expect(d).toContain('vertical sync on');
    expect(d).toContain('cassette out (MIC) low');
    m.cpu.portOut(0xFF, 0x00);
    d = chip(m, 'ula');
    expect(d).toContain('vertical sync off');
    expect(d).toContain('cassette out (MIC) high');
  });

  it('does not start vertical sync itself (an IN from 0xFE would)', () => {
    const m = machine('zx81');
    chip(m, 'ula');
    chip(m, 'ula');
    expect(chip(m, 'ula')).toContain('vertical sync off');
    expect(m.micLevel).toBe(1);
  });

  it('reads D_FILE from the system variables and the strap from the model', () => {
    const m = machine('zx81');
    m.memory.writeByte(0x400C, 0x7D);
    m.memory.writeByte(0x400D, 0x40);
    let d = chip(m, 'ula');
    expect(d).toContain('display file (D_FILE) at 0x407D');
    expect(d).toContain('IN bit 6 reads 1: the 50 Hz (UK) picture; 312 lines');
    d = chip(machine('ts1000'), 'ula');
    expect(d).toContain('IN bit 6 reads 0: the 60 Hz (US) picture; 262 lines');
  });

  it('says the ZX80 has no NMI generator', () => {
    expect(chip(machine('zx80'), 'ula')).toContain('no NMI generator (the ZX80)');
  });

  it('decodes the ZON X-81 tone written through ports 0xCF and 0x0F', () => {
    const m = machine('zx81', ALL);
    m.cpu.portOut(0xCF, 0); m.cpu.portOut(0x0F, 254);
    m.cpu.portOut(0xCF, 1); m.cpu.portOut(0x0F, 0);
    m.cpu.portOut(0xCF, 8); m.cpu.portOut(0x0F, 15);
    const d = chip(m, 'psg');
    expect(d).toMatch(/tone A {2}period 0x0FE {2}399\.9 Hz/);
    expect(d).toContain('volume 15');
    expect(d).toContain('clock 1.6250 MHz');
  });

  it('decodes the Chroma 81 register', () => {
    const m = machine('zx81', ALL);
    m.cpu.portOut(0x7FEF, 0x3A);
    const d = chip(m, 'chroma');
    expect(d).toContain('port 0x7FEF 0x3A: colour on, attribute file mode');
    expect(d).toContain('border 10 bright red');
    m.cpu.portOut(0x7FEF, 0x01);
    expect(chip(m, 'chroma')).toContain('colour off, character code mode');
    expect(chip(m, 'chroma')).toContain('border 1 blue');
  });

  it('decodes the ZX Printer motor and stylus', () => {
    const m = machine('zx81', ALL);
    expect(chip(m, 'printer')).toContain('motor stopped, stylus off');
    m.cpu.portOut(0xFB, 0x80);                 // bit 2 low: motor runs; bit 7: stylus on
    expect(chip(m, 'printer')).toContain('motor running, stylus powered');
    m.cpu.portOut(0xFB, 0x02);                 // slow speed, stylus off
    expect(chip(m, 'printer')).toContain('motor running, slow, stylus off');
    m.cpu.portOut(0xFB, 0x04);                 // bit 2 high: motor stops
    expect(chip(m, 'printer')).toContain('motor stopped');
  });
});
