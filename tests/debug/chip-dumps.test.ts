/**
 * The shared chip dumps in src/debug/chips/ that more than one machine uses,
 * driven through each chip's real register interface. Expectations come from
 * the data sheets, not from the dump code:
 *
 *  - Z80 CTC (Zilog Z80 CTC Technical Manual): control word bit 7 interrupt
 *    enable, bit 6 counter mode, bit 5 prescaler 256, bit 2 time constant
 *    follows, bit 0 = 1 marks a control word; a byte with bit 0 = 0 written to
 *    channel 0 is the vector base (bits 7-3). A timer reaches zero every
 *    prescaler × time constant clocks: 256 × 156 at 4 MHz is 9.984 ms, 100.2 Hz.
 *  - WD179x (FD179x data sheet): RESTORE (&00) leaves the track register 0
 *    and Type I status, where bit 2 is TRACK 00 and bit 7 NOT READY with no
 *    disc; SEEK (&10) steps until the track register equals the data
 *    register. INTRQ is cleared by reading the status register, so a dump
 *    must leave it set.
 *  - MC6821 PIA (Motorola data sheet): control bit 2 selects the data
 *    register over the DDR; bit 0 enables the C1 interrupt, bit 1 picks the
 *    rising edge; bit 5 set makes C2 an output, bits 4-3 = 11 drive it high.
 *  - SN76489 (TI SN76489AN data sheet): a tone sounds clock / (32 N); the
 *    Sega part holds its output for N 0 and 1 instead.
 */

import { describe, it, expect } from 'vitest';
import { Z80Ctc } from '@/cores/z80-ctc.ts';
import { WD179x } from '@/cores/wd179x.ts';
import { M6820 } from '@/cores/m6820.ts';
import { Sn76489 } from '@/cores/sn76489.ts';
import { ctcLines } from '@/debug/chips/z80-ctc.ts';
import { wd179xLines } from '@/debug/chips/wd179x.ts';
import { piaLines } from '@/debug/chips/m6820.ts';
import { sn76489Lines } from '@/debug/chips/sn76489.ts';
import { ampersandHex, cHex } from '@/debug/chips/format.ts';

describe('Z80 CTC dump', () => {
  it('works out a timer rate from the prescaler and time constant', () => {
    const ctc = new Z80Ctc();
    ctc.write(1, 0xA5);   // interrupt on, timer, ÷256, time constant follows
    ctc.write(1, 156);
    const dump = ctcLines(ctc, { hex: cHex, clockHz: 4_000_000 }).join('\n');
    expect(dump).toContain('channel 1  control 0xA5  timer ÷256, interrupt on');
    expect(dump).toMatch(/time constant 156\s+counter 156\s+running, zero every 9\.98 ms \(100\.2 Hz\)/);
  });

  it('names a counter channel\'s input and the vector base', () => {
    const ctc = new Z80Ctc();
    ctc.write(0, 0x60);   // vector base
    ctc.write(2, 0xD5);   // interrupt on, counter, time constant follows
    ctc.write(2, 0);      // a constant of 0 is 256
    const dump = ctcLines(ctc, { hex: cHex, clockHz: 4e6, inputs: ['', '', 'vsync', ''] }).join('\n');
    expect(dump).toContain('channel 2  control 0xD5  counter of CLK/TRG2 edges (vsync), interrupt on');
    expect(dump).toMatch(/time constant 256\s+counter 256\s+running/);
    expect(dump).toContain('vector base 0x60  no channel is requesting');
  });

  it('shows a channel that is waiting for its time constant as not yet counting', () => {
    const ctc = new Z80Ctc();
    ctc.write(3, 0x07);   // control, time constant follows, reset
    expect(ctcLines(ctc, { hex: cHex, clockHz: 4e6 }).join('\n')).toMatch(/channel 3[^\n]*\n[^\n]*waiting for its time constant/);
  });
});

describe('WD179x dump', () => {
  const fdc = (): WD179x => new WD179x({ statusBit7: 'not-ready', formatSectorsPerTrack: 10 });

  it('decodes Type I status after a RESTORE with no disc, without clearing INTRQ', () => {
    const f = fdc();
    f.writeTrack(7);
    f.writeCommand(0x00);
    const dump = wd179xLines(f, ampersandHex, ['0', '1']).join('\n');
    expect(dump).toMatch(/status &\w\w {2}Type I: not ready, [^\n]*track 0/);
    expect(dump).not.toMatch(/Type I: [^\n]*busy/);
    expect(dump).toContain('track &00 (0)');
    expect(dump).toContain('last command &00 RESTORE');
    expect(dump).toContain('drive 0: head on track 0, empty');
    const intrq = f.interruptRequest;
    wd179xLines(f, ampersandHex);
    expect(f.interruptRequest).toBe(intrq);
  });

  it('follows a SEEK to the data register\'s track', () => {
    const f = fdc();
    f.writeData(5);
    f.writeCommand(0x10);
    const dump = wd179xLines(f, ampersandHex, ['0', '1']).join('\n');
    expect(dump).toContain('track &05 (5)');
    expect(dump).toContain('last command &10 SEEK');
    expect(dump).toContain('drive 0: head on track 5');
  });

  it('says nothing has run since reset', () => {
    expect(wd179xLines(fdc(), ampersandHex).join('\n')).toContain('no command since reset');
  });
});

describe('6820 PIA dump', () => {
  it('decodes the control registers', () => {
    const p = new M6820();
    p.write(1, 0x07);   // CRA: port A: data register, C1 rising edge, interrupt on
    const dump = piaLines(p, { hex: ampersandHex, base: 0xD010, ports: ['keyboard', 'display'] }).join('\n');
    expect(dump).toContain('port A &D010');
    expect(dump).toContain('CR &07  data register selected; C1 (CA1) rising edge, interrupt on; C2 input');
    expect(dump).toContain('port B &D012');
    expect(dump).toMatch(/port B[^\n]*\n {2}CR &00 {2}DDR selected/);
  });
});

describe('SN76489 dump', () => {
  it('works out the pitch from the clock', () => {
    const p = new Sn76489(4_000_000, 48_000, 'mtx');
    p.write(0x8C); p.write(0x11);   // tone 0 period &11C = 284
    expect(sn76489Lines(p, cHex).join('\n')).toContain('tone 0  period 0x11C  440.1 Hz');
  });

  it('says a Sega part holds its output for a period of 0 or 1', () => {
    const p = new Sn76489(3_579_545, 48_000, 'sega');
    p.write(0x81); p.write(0x00);   // tone 0 period 1
    expect(sn76489Lines(p, cHex).join('\n')).toContain('tone 0  period 0x001  held (no tone)');
  });
});
