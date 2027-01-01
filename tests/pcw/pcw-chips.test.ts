/**
 * The PCW's `chip_state` dumps for state set through the real ports, with the
 * expectations worked out from the documentation rather than the dump code:
 *
 *  - Amstrad's PCW software interface specification, as docs/machines/
 *    amstrad-pcw.md quotes it: &F0-&F3 with b7 set put one block under reads
 *    and writes, with b7 clear writes go to block b2-0 and reads come from
 *    block b6-4; &F4 b7-4 force reads to follow writes at &C000, &0000,
 *    &8000 and &4000; reset maps blocks 0-3 in order; block numbers past the
 *    fitted RAM wrap (16 blocks on a 256K machine, so block 20 is block 4).
 *    The keyboard is the top sixteen bytes of block 3.
 *  - Roller RAM: &F5 b7-5 the block, b4-0 the offset in 512-byte units, so
 *    &5B is block 2 + 27 × 512 = &0B600. An entry holds the block in b15-13,
 *    the address within it in 16-byte units in b12-3, the row in b2-0, so
 *    &1234 is 0 · 16K + &246 · 16 + 4 = &02464.
 *  - &F7: (b7, b6) = 00 blank, 01 normal, 10 all ink, 11 reverse (Jacob
 *    Nevins' port notes). &F8 commands: 2/3/4 route the FDC interrupt to
 *    /NMI, /INT or neither, 7/8 screen on/off, 11/12 beeper on/off.
 *  - Timer: a tick every 52 lines of 64 µs = 3.328 ms, 300.5 Hz. Flyback is
 *    26 lines ending 16 before the first displayed line: lines 270-295 of 312
 *    at 50 Hz, 218-243 of 260 at 60 Hz. Status b4 is set on a 50 Hz machine,
 *    b3-0 the counter, which a read of &F4 clears and &F8 does not.
 *  - Printer status (John Elliott's PCW hardware guide): &FD b7 bail bar in,
 *    b6 finished, b2 paper = &C4 on a matrix; b7 ready, b5 and b4 set on the
 *    9512's controller = &B0, with b6 until it is initialised = &F0;
 *    &FC &F8 is "no error".
 *  - uPD765A (NEC data sheet): MSR &80 is RQM alone, idle.
 */

import { describe, it, expect } from 'vitest';
import { PcwMachine } from '@/machines/pcw/pcw-machine.ts';
import type { PcwModel } from '@/machines/pcw/models.ts';
import type { SettingsView } from '@/machines/machine.ts';

const view = (values: Record<string, unknown>): SettingsView => ({
  get<T>(key: string, fallback: T): T { return (key in values ? values[key] : fallback) as T; },
});
function machine(model: PcwModel = 'pcw8256', values: Record<string, unknown> = {}): PcwMachine {
  const m = new PcwMachine(model, null);
  m.start = async () => {};
  m.prepare(view(values));
  m.reset();
  return m;
}
const chip = (m: PcwMachine, name: string): string => {
  const c = m.services.debug.chips?.().find(s => s.name === name);
  if (!c) throw new Error(`no ${name} section`);
  return c.dump();
};
const hex2 = (v: number): string => `&${v.toString(16).toUpperCase().padStart(2, '0')}`;

describe('PCW chip_state', () => {
  it('lists the gate array, the FDC and the printer ports on every model', () => {
    for (const model of ['pcw8256', 'pcw8512', 'pcw9512', 'pcw9256'] as const) {
      expect(machine(model).services.debug.chips?.().map(c => c.name)).toEqual(['asic', 'fdc', 'printer']);
    }
  });

  it('decodes the reset banking, a split block, a wrapped block and the keyboard', () => {
    const m = machine();
    let asic = chip(m, 'asic');
    expect(asic).toContain('&0000-&3FFF  &F0 &80  block 0, reads and writes');
    expect(asic).toContain('&C000-&FFFF  &F3 &83  block 3, reads and writes');
    expect(asic).toContain('keyboard: block 3\'s &3FF0-&3FFF reads at &FFF0');
    m.cpu.portOut(0xF4, 0x00);
    m.cpu.portOut(0xF1, 0x25);
    m.cpu.portOut(0xF3, 0x94);
    asic = chip(m, 'asic');
    expect(asic).toContain('&4000-&7FFF  &F1 &25  writes to block 5, reads from block 2');
    expect(asic).toContain('&C000-&FFFF  &F3 &94  block 4, reads and writes (block 20 wraps to block 4)');
    expect(asic).toContain('keyboard: block 3\'s &3FF0-&3FFF is not paged in');
  });

  it('applies &F4\'s out-of-order bits', () => {
    const m = machine();
    m.cpu.portOut(0xF0, 0x21);   // write block 1, read block 2
    m.cpu.portOut(0xF4, 0x40);   // b6: &0000 reads follow writes
    expect(chip(m, 'asic')).toContain('&0000-&3FFF  &F0 &21  block 1, reads and writes (&F4 forces reads to follow writes)');
  });

  it('decodes the roller RAM, the first line\'s address and the video bits', () => {
    const m = machine();
    m.cpu.portOut(0xF5, 0x5B);
    m.cpu.portOut(0xF6, 0x00);
    const bank2 = m.memory.getRamBank(2);
    bank2[0x3600] = 0x34; bank2[0x3601] = 0x12;   // entry 0 = &1234
    m.cpu.portOut(0xF7, 0x80);
    let asic = chip(m, 'asic');
    expect(asic).toContain('&F5 &5B  roller RAM at &0B600 (block 2, offset 13824)');
    expect(asic).toContain('line 0 is fetched from &02464');
    expect(asic).toContain('&F7 &80  all ink');
    m.cpu.portOut(0xF7, 0xC0);
    m.cpu.portOut(0xF8, 8);
    asic = chip(m, 'asic');
    expect(asic).toContain('&F7 &C0  reverse video; &F8 screen off');
  });

  it('times the 300 Hz tick and places flyback at both frame rates', () => {
    let asic = chip(machine(), 'asic');
    expect(asic).toContain('timer: a tick every 52 lines, 3.33 ms (300.5 Hz)');
    expect(asic).toContain('50 Hz link: 312 lines, 256 shown, flyback lines 270-295');
    asic = chip(machine('pcw8256', { 'pcw-60hz': true }), 'asic');
    expect(asic).toContain('60 Hz link: 260 lines, 200 shown, flyback lines 218-243');
    expect(asic).toMatch(/status &0\w \(as &F8 reads it\): 60 Hz/);
  });

  it('shows the timer counter without clearing it', () => {
    const m = machine();
    for (let f = 0; f < 2; f++) m.tick();
    const status = m.cpu.portIn(0xF8);   // &F8 reads the counter without clearing it
    expect(status & 0x0F).toBeGreaterThan(0);
    const asic = chip(m, 'asic');
    expect(asic).toContain(`status ${hex2(status)} (as &F8 reads it): 50 Hz, counter ${status & 0x0F}`);
    expect(asic).toContain(`counter ${status & 0x0F} of 15`);
    chip(m, 'asic');
    expect(m.cpu.portIn(0xF4) & 0x0F).toBe(status & 0x0F);   // the dumps left it for &F4
  });

  it('follows the FDC interrupt routing and the beeper', () => {
    const m = machine();
    m.cpu.portOut(0xF8, 2);
    expect(chip(m, 'asic')).toContain('FDC interrupt goes to /NMI');
    m.cpu.portOut(0xF8, 3);
    expect(chip(m, 'asic')).toContain('FDC interrupt goes to /INT');
    m.cpu.portOut(0xF8, 4);
    m.cpu.portOut(0xF8, 11);
    const asic = chip(m, 'asic');
    expect(asic).toContain('FDC interrupt goes to nothing');
    expect(asic).toContain('beeper on');
  });

  it('decodes the uPD765A and which drives are connected', () => {
    const m = machine();
    m.cpu.portOut(0x01, 0x03); m.cpu.portOut(0x01, 0xA1); m.cpu.portOut(0x01, 0x03);
    const fdc = chip(m, 'fdc');
    expect(fdc).toContain('MSR &80  idle phase: ready');
    expect(fdc).toContain('last command SPECIFY');
    expect(fdc).toContain('drive B: not connected');
    expect(chip(machine('pcw8512'), 'fdc')).toMatch(/drive B: cylinder 0, empty/);
  });

  it('reports the printer status the ports return', () => {
    const matrix = machine('pcw8256');
    expect(chip(matrix, 'printer')).toContain('&FD reads &C4');
    expect(chip(matrix, 'printer')).toContain('&FC reads &F8: no error');
    const daisy = machine('pcw9512');
    expect(chip(daisy, 'printer')).toContain('daisywheel controller');
    expect(chip(daisy, 'printer')).toContain('&FD reads &F0');
    daisy.cpu.portOut(0x1FC, 0x12); daisy.cpu.portOut(0x0FC, 0);
    daisy.cpu.portIn(0x0FC);
    expect(chip(daisy, 'printer')).toContain('&FD reads &B0');
  });
});
