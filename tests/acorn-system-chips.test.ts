/**
 * The Acorn System's `chip_state` dumps, for state set through the cards' real
 * addresses, with expectations from the parts' data sheets and the System's
 * card wiring rather than from the dump code:
 *
 *  - INS8154 (National data sheet; the System's CPU card at &0E00): +0/+1 the
 *    port A/B data, +2/+3 their direction registers (1 = output), RAM at
 *    +&80-+&FF. Port A bit 6 is the cassette output, bit 7 the CUTS input;
 *    port B is the ASCII keyboard, its code on bits 0-6 with bit 7 low while a
 *    key is down.
 *  - 6522A on the System 5's 2 MHz CPU card at &0E20 (R6522 data sheet): ACR
 *    bit 6 makes T1 free-running, interrupting every latch + 2 cycles, so a
 *    latch of &03E6 (998) at 2 MHz is every 1000 cycles = 500 µs.
 *  - 6845 (HD6845S data sheet): R1 characters a row, R12-R13 the display start,
 *    R14-R15 the cursor address. With 40 a row and the screen at MA 0, MA &55
 *    (85) is column 5 of row 2; on the 80-column card it is column 5 of row 1.
 *    The teletext card's 1K of character RAM is at &0400 and its CRTC at &0800;
 *    the 80×25 card's 2K at &1000 and its CRTC at &1840.
 *  - 8271 (Intel data sheet; the System's disc card at &0A00): command &29 is
 *    SEEK, with bits 7-6 the drive select (&40 = drive 0), so &69 seeks drive 0
 *    to the track in its one parameter. Status bit 4 is result full and bit 3
 *    the interrupt; reading the result register (+1) empties it.
 *  - Cards per model: Systems 2-4 have the 8154, the System 5 the 6522A;
 *    Systems 3-5 carry the 8271 card.
 */

import { describe, it, expect } from 'vitest';
import { AcornSystemMachine } from '@/machines/acorn-system/machine.ts';
import type { AcornSystemModel } from '@/machines/acorn-system/models.ts';
import { parseSsd } from '@/media/floppy/ssd.ts';

const chip = (m: AcornSystemMachine, name: string): string => {
  const c = m.services.debug.chips?.().find(s => s.name === name);
  if (!c) throw new Error(`no ${name} section`);
  return c.dump();
};
const names = (model: AcornSystemModel): string[] =>
  new AcornSystemMachine(model, null).services.debug.chips?.().map(c => c.name) ?? [];
const crtc = (m: AcornSystemMachine, reg: number, val: number): void => {
  m.memory.writeByte(m.vdu.crtcBase, reg);
  m.memory.writeByte(m.vdu.crtcBase + 1, val);
};

describe('Acorn System chip_state', () => {
  it('lists the keyboard chip each CPU card has, the VDU, and the disc card where fitted', () => {
    expect(names('acorn-system2')).toEqual(['pia', 'crtc', 'vdu']);
    expect(names('acorn-system3')).toEqual(['pia', 'crtc', 'vdu', 'fdc']);
    expect(names('acorn-system4')).toEqual(['pia', 'crtc', 'vdu', 'fdc']);
    expect(names('acorn-system5')).toEqual(['via', 'crtc', 'vdu', 'fdc']);
  });

  it('decodes the 8154: the cassette output on port A and a key on port B', () => {
    const m = new AcornSystemMachine('acorn-system2', null);
    m.memory.writeByte(0x0E02, 0x40);          // port A: bit 6 an output
    m.memory.writeByte(0x0E00, 0x40);          // cassette output high
    m.pressKey(0x41);
    const d = chip(m, 'pia');
    expect(d).toContain('port A &0E00  latch &40  DDR &40');
    expect(d).toContain('cassette out (bit 6, output) 1');
    expect(d).toContain('port B &0E01  latch &00  DDR &00  reads &41  the keyboard');
    expect(d).toContain('key down: &41 "A"');
    m.releaseKey();
    expect(chip(m, 'pia')).toContain('no key down (bit 7 high)');
  });

  it('decodes the System 5 VIA timer at its 2 MHz clock', () => {
    const m = new AcornSystemMachine('acorn-system5', null);
    m.memory.writeByte(0x0E2B, 0x40);          // ACR: T1 free-running
    m.memory.writeByte(0x0E24, 0xE6);          // T1 latch low
    m.memory.writeByte(0x0E25, 0x03);          // T1 counter high: load and start
    const d = chip(m, 'via');
    expect(d).toContain('latch &03E6  free-running, every 500 µs');
    expect(d).toMatch(/ORA &0E21 .* the keyboard: no key down/);
  });

  it('places the cursor on the 40- and 80-column screens', () => {
    for (const [model, where] of [['acorn-system2', 'cursor at &0455: column 5, row 2'], ['acorn-system5', 'cursor at &1055: column 5, row 1']] as const) {
      const m = new AcornSystemMachine(model, null);
      crtc(m, 1, model === 'acorn-system5' ? 80 : 40);
      crtc(m, 6, 25);
      crtc(m, 12, 0); crtc(m, 13, 0);
      crtc(m, 14, 0); crtc(m, 15, 0x55);
      const d = chip(m, 'vdu');
      expect(d).toContain(where);
    }
    expect(chip(new AcornSystemMachine('acorn-system2', null), 'vdu')).toContain('character RAM &0400-&07FF (1K), CRTC at &0800');
    expect(chip(new AcornSystemMachine('acorn-system5', null), 'vdu')).toContain('character RAM &1000-&17FF (2K), CRTC at &1840');
  });

  it('decodes the CRTC through the VDU card', () => {
    const m = new AcornSystemMachine('acorn-system2', null);
    crtc(m, 1, 40);
    crtc(m, 9, 9);
    const d = chip(m, 'crtc');
    expect(d).toContain('R1  horizontal displayed &28  40 characters');
    expect(d).toContain('R9  max raster           &09  10 lines a row');
  });

  it('shows a SEEK\'s result waiting without taking it, and the head on the new track', () => {
    const m = new AcornSystemMachine('acorn-system3', null);
    m.disk!.insertDisk(parseSsd(new Uint8Array(2560 * 40), false), 0);
    m.memory.writeByte(0x0A00, 0x69);          // SEEK, drive 0
    m.memory.writeByte(0x0A01, 5);             // to track 5
    for (let i = 0; i < 200 && (m.memory.readByte(0x0A00) & 0x80) !== 0; i++) m.fdc.tick(1000);
    let d = chip(m, 'fdc');
    expect(d).toContain('status &0A00 &18: result full, interrupt');
    expect(d).toContain('drive 0: head on track 5, disc in, 40 tracks');
    // The dump left the result where it was: the bus read still finds it.
    d = chip(m, 'fdc');
    expect(d).toContain('result full');
    expect(m.memory.readByte(0x0A01)).toBe(0x00);   // completed without error
    expect(chip(m, 'fdc')).toMatch(/status &0A00 &00: none/);
  });
});
