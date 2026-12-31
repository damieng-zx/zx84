/**
 * The Einstein's `chip_state` dumps for state set through the real ports, with
 * the expectations worked out from the hardware docs rather than the dump code:
 *
 *  - I/O map (docs/machines/tatung-einstein.md, after MAME's einstein driver):
 *    AY register select 0x02, write 0x03; VDP data 0x08, control 0x09; WD1770
 *    0x18-0x1B; drive select 0x23 (one-hot drive on bits 0-3, side on bit 4);
 *    any access to 0x24 flips the MOS overlay, under which the TC-01's 8KB
 *    MOS reads at 0x0000 and 0x2000 and 0x4000-0x7FFF reads 0xFF; ports
 *    0x20/0x21/0x25 bit 0 set masks the keyboard/ADC/fire interrupt; CTC
 *    0x28-0x2B; status port 0x20 b7 SHIFT, b6 CONTROL, b5 GRAPH, b1-0 fire,
 *    all active low.
 *  - TMS9918A (TI data manual §2): a register write is the value, then
 *    &80 | register, on the control port; R1 bit 7 4/16K, 6 display, 5 IE,
 *    1 SIZE. Status bit 7 is the frame flag, cleared only by a status read.
 *  - V9938 (Yamaha technical data book): M3/M4/M5 are R0 bits 1/2/3, M1/M2
 *    R1 bits 4/3; M4+M3 is GRAPHIC 4, whose display page is R2 bits 6-5 in
 *    32K steps; R9 bit 7 is 212 lines, bit 1 PAL; the sprite attribute
 *    table is R11 b1-0 (A16-A15) and R5 (A14-A7).
 *  - AY-3-8910 at the Einstein's 2 MHz (TC-01 service manual): f = clock /
 *    (16 TP), so TP &11C = 284 gives 440.1 Hz.
 *  - Z80 CTC (Zilog technical manual): control bit 7 interrupt, 6 counter,
 *    5 prescaler 256, 2 time constant follows, 0 control word. A timer zero
 *    counts every prescaler × TC / clock; on the Einstein the CTC is clocked
 *    at 4 MHz, so &A5 with TC 125 is 256 × 125 / 4 MHz = 8 ms, 125 Hz.
 *    CLK/TRG0-2 are the 2 MHz system clock, ZC/TO2 drives CLK/TRG3.
 */

import { describe, it, expect } from 'vitest';
import { EinsteinMachine } from '@/machines/einstein/einstein-machine.ts';
import { Tms9918a } from '@/cores/tms9918a.ts';
import { STATUS_LINE } from '@/machines/einstein/einstein-keyboard.ts';
import type { EinsteinModel } from '@/models.ts';

function machine(model: EinsteinModel = 'einstein-tc01'): EinsteinMachine {
  const m = new EinsteinMachine(model, null);
  m.reset();
  return m;
}
const chip = (m: EinsteinMachine, name: string): string => {
  const c = m.services.debug.chips?.().find(s => s.name === name);
  if (!c) throw new Error(`no ${name} section`);
  return c.dump();
};
const vdpReg = (m: EinsteinMachine, reg: number, val: number): void => { m.cpu.portOut(0x09, val); m.cpu.portOut(0x09, 0x80 | reg); };
const psg = (m: EinsteinMachine, reg: number, val: number): void => { m.cpu.portOut(0x02, reg); m.cpu.portOut(0x03, val); };

describe('Einstein chip_state', () => {
  it('lists the VDP, PSG, CTC, FDC, the ROM overlay and the board latches, and the TC-01\'s PIO', () => {
    expect(machine().services.debug.chips?.().map(c => c.name)).toEqual(['vdp', 'psg', 'ctc', 'pio', 'fdc', 'paging', 'board']);
    expect(machine('einstein-256').services.debug.chips?.().map(c => c.name)).toEqual(['vdp', 'psg', 'ctc', 'fdc', 'paging', 'board']);
  });

  it('decodes the PIO, and the speech synthesiser only when it is fitted', () => {
    const m = machine();
    m.speech!.loadRom(new Uint8Array(2048));
    m.setSpeech(true);
    m.cpu.portOut(0x33, 0xCF); m.cpu.portOut(0x33, 0x7F);   // port B: bit control, b7 the only output
    const [a, b] = chip(m, 'pio').split('\n');
    expect(a).toContain('mode 1 input');
    expect(b).toContain('mode 3 bit control, inputs 0x7F');
    expect(chip(m, 'speech')).toContain('sounds taken 1, the last 63');   // open lines read high
    m.setSpeech(false);
    expect(() => chip(m, 'speech')).toThrow();
  });

  it('decodes the TC-01\'s TMS9929A and leaves its frame flag set', () => {
    const m = machine();
    vdpReg(m, 1, 0xE2); vdpReg(m, 7, 0xF4);
    (m.vdp as Tms9918a).raiseFrameInterrupt();
    const vdp = chip(m, 'vdp');
    expect(vdp).toContain('16K VRAM, display on, frame interrupt enabled, sprites 16×16');
    expect(vdp).toContain('backdrop 4 (dark blue)');
    expect(vdp).toContain('status 0x80  frame interrupt');
    chip(m, 'vdp');
    expect(m.cpu.portIn(0x09) & 0x80).toBe(0x80);   // the dumps did not read it away
  });

  it('decodes the 256\'s V9938 mode and display page', () => {
    const m = machine('einstein-256');
    vdpReg(m, 0, 0x06); vdpReg(m, 1, 0x40); vdpReg(m, 2, 0x3F); vdpReg(m, 9, 0x82);
    vdpReg(m, 5, 0xEF); vdpReg(m, 11, 0x01);
    const vdp = chip(m, 'vdp');
    expect(vdp).toContain('mode: GRAPHIC 4, 256 pixels across in 16 colours (M1 0, M2 0, M3 1, M4 1, M5 0)');
    expect(vdp).toContain('display page 1 at 0x08000');
    expect(vdp).toContain('212 lines, PAL 50 Hz');
    // Sprite attributes: R11 b1-0 are A16-A15, R5 A14-A7: 0x08000 | 0xEF << 7.
    expect(vdp).toContain('sprite attributes 0x0F780');
  });

  it('decodes the PSG, its tone from the 2 MHz clock, and the keyboard row it selects', () => {
    const m = machine();
    psg(m, 0, 0x1C); psg(m, 1, 0x01); psg(m, 7, 0x7E); psg(m, 8, 0x0F);
    psg(m, 14, 0xFB);   // select row 2
    m.keyboard.setKey(2, 3, true);
    const dump = chip(m, 'psg');
    expect(dump).toMatch(/tone A\s+period 0x11C\s+440\.1 Hz\s*tone on\s+noise off\s+volume 15/);
    expect(dump).toContain('clock 2.0000 MHz');
    expect(dump).toContain('keyboard: row 2 selected (mask 0xFB), columns read 0xF7');
  });

  it('works out a CTC timer rate and names the board wiring', () => {
    const m = machine();
    m.cpu.portOut(0x29, 0xA5); m.cpu.portOut(0x29, 125);   // ch1: int, timer /256, TC 125
    m.cpu.portOut(0x2A, 0x45); m.cpu.portOut(0x2A, 10);    // ch2: counter, TC 10
    const ctc = chip(m, 'ctc');
    expect(ctc).toMatch(/channel 1\s+control 0xA5\s+timer ÷256, interrupt on/);
    expect(ctc).toContain('time constant 125  counter 125  running, zero every 8.00 ms (125.0 Hz)');
    expect(ctc).toContain('counter of CLK/TRG2 edges (the 2 MHz system clock), interrupt off');
    expect(ctc).toContain('ZC/TO2 drives CLK/TRG3');
  });

  it('decodes the drive select latch onto the WD1770', () => {
    const m = machine();
    m.cpu.portOut(0x23, 0x12);   // drive 1, side 1
    m.cpu.portOut(0x19, 5);      // track register
    const fdc = chip(m, 'fdc');
    expect(fdc).toContain('selected drive B, side 1, double (MFM) density, motor on');
    expect(fdc).toContain('track 0x05 (5)');
    expect(fdc).toContain('no command since reset');
  });

  it('follows the ROM overlay without flipping it', () => {
    const m = machine();
    expect(chip(m, 'paging')).toContain('ROM overlay on: the 8KB MOS reads at 0x0000 and again at 0x2000, and 0x4000-0x7FFF reads 0xFF');
    expect(m.memory.romPagedIn).toBe(true);   // a dump is not an access to 0x24
    m.cpu.portOut(0x24, 0);
    expect(chip(m, 'paging')).toContain('ROM overlay off');
  });

  it('shows the interrupt masks, the status port and a pending key without clearing it', () => {
    const m = machine();
    m.cpu.portOut(0x20, 0x00);   // enable the keyboard interrupt
    m.cpu.portOut(0x21, 0x01);   // ADC stays masked
    m.keyboard.setKey(STATUS_LINE, 7, true);   // SHIFT
    m.keyboard.setKey(0, 0, true);
    psg(m, 14, 0x00);            // every row selected
    m.scanBoardInterrupts();
    const board = chip(m, 'board');
    expect(board).toMatch(/keyboard\s+vector 0xF7\s+enabled, requesting/);
    expect(board).toMatch(/ADC\s+vector 0xFB\s+masked, idle/);
    expect(board).toContain('status port 0x20 reads 0x7F: held SHIFT');
    chip(m, 'board');
    expect(m.boardIntPending & 0x01).toBe(0x01);   // only a read of port 0x20 clears it
  });
});
