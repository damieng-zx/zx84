/**
 * The MTX's `chip_state` dumps for state set through the real ports, with the
 * expectations worked out from the hardware docs rather than the dump code:
 *
 *  - I/O map (docs/machines/memotech-mtx.md): 00h IOBYTE (b7 RELCPMH all-RAM
 *    mode, b6-4 ROM page at 0x2000, b3-0 RAM page), 01h/02h VDP data/control,
 *    05h keyboard drive lines (active low), 06h the sound latch a read of 03h
 *    strobes into the SN76489A, 08h-0Bh CTC, 14h FDX latch (b0 drive, b1 side,
 *    b2 motor, b4 double density), 38h/39h the 80-column board's 6845.
 *    16K block 0 is common at 0xC000; unfitted blocks read 0xFF; ROM page 5
 *    is FDX Disk BASIC. The FDX drives are B: and C:.
 *  - SN76489A (TI data sheet): a latch byte 1 cc 0 dddd sets a tone's low four
 *    bits, a data byte its high six; f = clock / (32 N), and the MTX clocks
 *    it at its 4 MHz system clock, so N = &FE = 254 sounds 492.1 Hz.
 *    1 cc 1 aaaa sets attenuation in 2 dB steps (4 → −8 dB).
 *  - TMS9918A (TI data manual §2): register write = value, then &80 | reg on
 *    the control port; status bit 7 is the frame flag, cleared by a read.
 *  - Z80 CTC (Zilog technical manual): control &A5 = interrupt, timer,
 *    prescaler 256, TC follows; zero every 256 × 125 / 4 MHz = 8 ms (125 Hz).
 *    &C5 is counter mode; on the MTX channel 0 counts the VDP's /INT.
 *  - 6845 (HD6845S data sheet): R1 is the characters displayed per line.
 */

import { describe, it, expect } from 'vitest';
import { MtxMachine } from '@/machines/mtx/mtx-machine.ts';
import type { MtxModel } from '@/machines/mtx/models.ts';

function machine(model: MtxModel = 'mtx512'): MtxMachine {
  const m = new MtxMachine(model, null);
  m.reset();
  return m;
}
const names = (m: MtxMachine): string[] => m.services.debug.chips?.().map(c => c.name) ?? [];
const chip = (m: MtxMachine, name: string): string => {
  const c = m.services.debug.chips?.().find(s => s.name === name);
  if (!c) throw new Error(`no ${name} section`);
  return c.dump();
};
const sound = (m: MtxMachine, byte: number): void => { m.cpu.portOut(0x06, byte); m.cpu.portIn(0x03); };

describe('MTX chip_state', () => {
  it('lists the FDX only while it is fitted and the 6845 only with the 80-column board', () => {
    const m = machine();
    expect(names(m)).toEqual(['vdp', 'psg', 'ctc', 'paging', 'ports', 'fdc']);
    m.setFloppyEnabled(false);
    expect(names(m)).toEqual(['vdp', 'psg', 'ctc', 'paging', 'ports']);
    m.set80ColumnEnabled(true);
    expect(names(m)).toEqual(['vdp', 'psg', 'ctc', 'paging', 'ports', 'crtc']);
  });

  it('shows the frame flag without clearing it', () => {
    const m = machine();
    m.cpu.portOut(0x02, 0xE0); m.cpu.portOut(0x02, 0x81);
    m.vdp.raiseFrameInterrupt();
    expect(chip(m, 'vdp')).toContain('status 0x80  frame interrupt');
    expect(chip(m, 'vdp')).toContain('INT line asserted');
    expect(m.cpu.portIn(0x02) & 0x80).toBe(0x80);
  });

  it('decodes the SN76489A written through the port 6 latch, and the latch itself', () => {
    const m = machine();
    sound(m, 0x8E); sound(m, 0x0F);   // tone 0, N = &0FE
    sound(m, 0x94);                   // tone 0 attenuation 4
    m.cpu.portOut(0x06, 0xBF);        // latched but not strobed
    const psg = chip(m, 'psg');
    expect(psg).toContain('tone 0  period 0x0FE  492.1 Hz  attenuation 4 (−8 dB)');
    expect(psg).toContain('port 06h sound latch 0xBF');
    expect(psg).toContain('tone 1  period 0x000');   // the un-strobed &BF has not reached the chip
  });

  it('works out a CTC timer rate and names channel 0\'s VDP input', () => {
    const m = machine();
    m.cpu.portOut(0x09, 0xA5); m.cpu.portOut(0x09, 0x7D);
    m.cpu.portOut(0x08, 0xC5); m.cpu.portOut(0x08, 0x01);
    const ctc = chip(m, 'ctc');
    expect(ctc).toContain('time constant 125  counter 125  running, zero every 8.00 ms (125.0 Hz)');
    expect(ctc).toMatch(/channel 0\s+control 0xC5\s+counter of CLK\/TRG0 edges \(the VDP's \/INT\), interrupt on/);
  });

  it('decodes the IOBYTE into what each 16K reads', () => {
    const m = machine();
    m.cpu.portOut(0x00, 0x00);
    let paging = chip(m, 'paging');
    expect(paging).toContain('IOBYTE 0x00  ROM mode, ROM page 0, RAM page 0');
    expect(paging).toContain('0x2000-0x3FFF  ROM page 0: BASIC');
    expect(paging).toMatch(/0xC000-0xFFFF\s+RAM block 0 \(common to every page\)/);
    m.cpu.portOut(0x00, 0x52);   // ROM page 5, RAM page 2: beyond a 64K MTX512
    paging = chip(m, 'paging');
    expect(paging).toContain('0x2000-0x3FFF  ROM page 5: FDX Disk BASIC');
    expect(paging).toContain('0x4000-0x7FFF  nothing (reads 0xFF, writes are lost)');
    m.cpu.portOut(0x00, 0x80);
    paging = chip(m, 'paging');
    expect(paging).toContain('RELCPMH set: all-RAM (CP/M) mode');
    expect(paging).toMatch(/0x0000-0x3FFF\s+RAM block \d/);
  });

  it('shows the keyboard drive line', () => {
    const m = machine();
    m.cpu.portOut(0x05, 0xFB);
    expect(chip(m, 'ports')).toContain('port 05h keyboard drive 0xFB: line 2 driven');
  });

  it('decodes the FDX latch', () => {
    const m = machine();
    m.cpu.portOut(0x14, 0x15);
    const fdc = chip(m, 'fdc');
    expect(fdc).toContain('port 14h latch 0x15: drive C, side 0, motor on, double density');
    expect(fdc).toContain('selected drive C, side 0');
  });

  it('decodes the 80-column board\'s 6845', () => {
    const m = machine();
    m.set80ColumnEnabled(true);
    m.cpu.portOut(0x38, 1); m.cpu.portOut(0x39, 80);
    expect(chip(m, 'crtc')).toMatch(/R1\s+horizontal displayed\s+0x50\s+80 characters/);
  });
});
