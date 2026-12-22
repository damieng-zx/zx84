/**
 * The debugger's chip dumps for the BBC Micro: they name the chips, decode
 * what a program set up through sheila, and leave the chips alone.
 *
 * Expected values are worked out by hand from the Advanced User Guide and the
 * data sheets, not from the code under test:
 *  - screen start = (R12:R13) × 8 in the bitmap modes; Mode 7's &2800 is &7C00
 *  - Citadel's screen: R1 = 80 bytes a line × R6 = 24 rows × 8 = 15360 bytes
 *  - a palette byte is logical colour << 4 | (physical EOR 7)
 *  - free-running VIA T1 interrupts every latch + 2 cycles of the 1 MHz bus,
 *    so the MOS's &270E is 10000 µs (100 Hz)
 *  - SN76489 tone f = 4 MHz / (32 × N): N = &11C (284) is 440.1 Hz, N = 0
 *    counts as 1024 (122.1 Hz); attenuation is 2 dB a step
 */

import { describe, it, expect } from 'vitest';
import { BbcMachine } from '@/machines/bbc/bbc-machine.ts';
import { writeBbcIo, writeIc32 } from '@/machines/bbc/bbc-io.ts';

const dump = (m: BbcMachine, name: string): string => {
  const chip = m.services.debug.chips?.().find(c => c.name === name);
  expect(chip, name).toBeDefined();
  return chip!.dump();
};

function crtc(m: BbcMachine, values: Record<number, number>): void {
  for (const [reg, v] of Object.entries(values)) {
    writeBbcIo(m, 0xFE00, Number(reg));
    writeBbcIo(m, 0xFE01, v);
  }
}

describe('BBC chip_state', () => {
  it('offers the CRTC, video ULA, both VIAs, the sound chip and the ADC on a Model B', () => {
    const m = new BbcMachine('bbc-b', null);
    expect(m.services.debug.chips?.().map(c => c.name)).toEqual(['crtc', 'ula', 'sysvia', 'uservia', 'psg', 'adc']);
    m.destroy();
  });

  it('leaves out the User VIA and ADC the Model A does not fit', () => {
    const m = new BbcMachine('bbc-a', null);
    expect(m.services.debug.chips?.().map(c => c.name)).toEqual(['crtc', 'ula', 'sysvia', 'psg']);
    m.destroy();
  });

  it('decodes a shortened Mode 2 screen at &4400 (as Citadel sets it up)', () => {
    const m = new BbcMachine('bbc-b', null);
    crtc(m, { 0: 0x7F, 1: 0x50, 2: 0x62, 3: 0x28, 4: 0x26, 5: 0, 6: 0x18, 7: 0x23, 8: 0, 9: 7, 12: 0x08, 13: 0x80 });
    writeBbcIo(m, 0xFE20, 0xF4);                 // Mode 2: 2 MHz, 20 characters a line
    writeIc32(m, 0x04, 0x0F);                    // C0 low
    writeIc32(m, 0x0D, 0x0F);                    // C1 high: the 20K wrap of modes 0-2
    const ula = dump(m, 'ula');
    expect(ula).toContain('CRTC clock 2 MHz, 20 characters a line');
    expect(ula).toContain('screen: mode 2, 160×192 pixels, 16 colours');
    expect(ula).toContain('starts at &4400, 15360 bytes (&3C00); hardware scroll wraps &3000-&7FFF');
    const c = dump(m, 'crtc');
    expect(c).toMatch(/R0 +horizontal total +&7F +128 characters a line/);
    expect(c).toMatch(/R3 +sync widths +&28 +hsync 8 characters, vsync 2 lines/);
    expect(c).toMatch(/R6 +vertical displayed +&18 +24 character rows/);
    expect(c).toContain('display start        &0880');
    m.destroy();
  });

  it('names the logical-to-physical palette, flashing colours included', () => {
    const m = new BbcMachine('bbc-b', null);
    writeBbcIo(m, 0xFE20, 0xF4);                 // 16 logical colours
    writeBbcIo(m, 0xFE21, 0x07);                 // 0 → physical 0, black
    writeBbcIo(m, 0xFE21, 0xB6);                 // 11 → physical 1, red
    writeBbcIo(m, 0xFE21, 0xF8);                 // 15 → physical 15, flashing white/black
    const ula = dump(m, 'ula');
    expect(ula).toContain('palette (16 logical colours)');
    expect(ula).toMatch(/(^| )0 +black\b/m);
    expect(ula).toMatch(/\b11 red\b/);
    expect(ula).toMatch(/\b15 flashing white\/black\b/);
    m.destroy();
  });

  it('puts the Mode 7 screen at &7C00', () => {
    const m = new BbcMachine('bbc-b', null);
    crtc(m, { 1: 40, 6: 25, 12: 0x28, 13: 0x00 });
    writeBbcIo(m, 0xFE20, 0x4B);                 // teletext select
    const ula = dump(m, 'ula');
    expect(ula).toContain('screen: mode 7 (teletext)');
    expect(ula).toContain('starts at &7C00, 40 columns × 25 rows');
    m.destroy();
  });

  it('shows the 100 Hz free-running T1 and reads the flags without clearing them', () => {
    const m = new BbcMachine('bbc-b', null);
    writeBbcIo(m, 0xFE4B, 0x40);                 // ACR: T1 free-running
    writeBbcIo(m, 0xFE44, 0x0E);                 // T1 latch low
    writeBbcIo(m, 0xFE45, 0x27);                 // T1 high: load and start
    writeBbcIo(m, 0xFE4C, 0x01);                 // PCR: CA1 on a rising edge
    writeBbcIo(m, 0xFE4E, 0x82);                 // IER: enable CA1 (vsync)
    m.sysVia.setCA1(false);
    m.sysVia.setCA1(true);
    const via = dump(m, 'sysvia');
    expect(via).toContain('latch &270E  free-running, every 10000 µs (100.00 Hz)');
    expect(via).toContain('IFR &82  CA1 (vsync)');
    expect(via).toContain('IER &02  CA1 (vsync)');
    expect(via).toContain('IRQ asserted');
    // A real IFR read through the bus would leave it alone too, but a T1 or
    // port read clears flags; the dump must not, however often it is taken.
    dump(m, 'sysvia');
    expect(m.sysVia.ifr & 0x02).toBe(0x02);
    m.destroy();
  });

  it('reports the IC32 latch and the fire buttons', () => {
    const m = new BbcMachine('bbc-b', null);
    writeIc32(m, 0x0B, 0x0F);                    // latch 3 high: keyboard auto-scan
    writeIc32(m, 0x06, 0x0F);                    // latch 6 low: caps lock LED on
    m.joystickPress('fire', true, 0);
    const via = dump(m, 'sysvia');
    expect(via).toContain('keyboard auto-scan');
    expect(via).toContain('caps lock on, shift lock off');
    expect(via).toContain('fire buttons: 1 down, 2 up');
    m.destroy();
  });

  it('decodes the SN76489 tones and noise into pitch and level', () => {
    const m = new BbcMachine('bbc-b', null);
    m.psg.write(0x8C); m.psg.write(0x11);       // tone 0 period &11C
    m.psg.write(0x94);                           // tone 0 attenuation 4
    m.psg.write(0xA0); m.psg.write(0x00);       // tone 1 period 0
    m.psg.write(0xE5);                           // noise: white, rate 1
    m.psg.write(0xF0);                           // noise full volume
    const psg = dump(m, 'psg');
    expect(psg).toContain('tone 0  period &11C  440.1 Hz  attenuation 4 (−8 dB)');
    expect(psg).toContain('tone 1  period &000  122.1 Hz');
    expect(psg).toContain('tone 2  period &000  122.1 Hz  off');
    expect(psg).toContain('white, clocked as tone period &020  attenuation 0 (full)');
    expect(psg).toContain('latched register 7 (noise volume)');
    m.destroy();
  });
});
