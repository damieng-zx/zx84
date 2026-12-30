/**
 * The MSX's `chip_state` dumps for state set through the real ports, with the
 * expectations worked out from the hardware docs rather than the dump code:
 *
 *  - VDP (TI TMS9918A data manual, section 2): a register write is the value,
 *    then &80 | register, on port 0x99; R0 bit 1 is M3, R1 bits 7-0 are 4/16K,
 *    BLANK, IE, M1, M2, -, SIZE, MAG. Name table R2·&400, sprite attributes
 *    R5·&80, sprite patterns R6·&800; in Graphics II R3 &FF and R4 &03 put the
 *    colour table at &2000 and patterns at &0000 with every address bit used
 *    (mask &1FFF). A sprite Y of &D0 ends the list; colour bit 7 is the early
 *    clock. Colour 4 is dark blue, 15 white. Status bit 7 is the frame flag.
 *  - PSG at 1.789772 MHz (MSX standard): f = clock / (16 TP), so TP 254 gives
 *    440.4 Hz. R7 &B8 (the BIOS's value) has port A an input and port B an
 *    output; R15 bit 6 picks joystick port 2, bit 7 low lights the kana LED.
 *  - PPI (MSX Technical Handbook): port A has two bits per page for the primary
 *    slot; port C bits 3-0 are the keyboard row, bit 4 the cassette motor (low
 *    = on), bit 6 the CAPS LED (low = on). The HX-10 has its BIOS/BASIC in slot
 *    0 pages 0-1 and its 64K RAM in slot 2.
 *  - Disk interface (the Philips/Sony/National cards' map, as the card's own
 *    tests give it): 7FF8 status/command, 7FF9 track, 7FFA sector, 7FFB data,
 *    7FFC side (bit 0), 7FFD drive (bits 0-1) + LED (bit 6) + motor (bit 7),
 *    7FFF the INTRQ (bit 7) and DRQ (bit 6) flags. WD2793 data sheet: SEEK is
 *    0x1x with the target track in the data register, RESTORE 0x0x; Type I
 *    status bit 2 is TRACK 00, bit 7 NOT READY; INTRQ is set when a command
 *    ends and reset by reading the status register.
 */

import type { Tms9918a } from '@/cores/tms9918a.ts';
import { describe, it, expect } from 'vitest';
import { MsxMachine } from '@/machines/msx/msx-machine.ts';
import { blankMsxDisk } from '@/media/floppy/msx-disk.ts';

const chip = (m: MsxMachine, name: string): string => {
  const c = m.services.debug.chips?.().find(s => s.name === name);
  if (!c) throw new Error(`no ${name} section`);
  return c.dump();
};
const vdpReg = (m: MsxMachine, reg: number, val: number): void => { m.cpu.portOut(0x99, val); m.cpu.portOut(0x99, 0x80 | reg); };
const psg = (m: MsxMachine, reg: number, val: number): void => { m.cpu.portOut(0xA0, reg); m.cpu.portOut(0xA1, val); };

describe('MSX chip_state', () => {
  it('lists the VDP, PSG, PPI and slot map, and the FDC once the disk interface is fitted', () => {
    const m = new MsxMachine('hx-10');
    expect(m.services.debug.chips?.().map(c => c.name)).toEqual(['vdp', 'psg', 'ppi', 'slots']);
    const card = new Uint8Array(0x4000).fill(0xFF);
    card[0] = 0x41; card[1] = 0x42;
    m.loadDiskRom(card);
    m.setFloppyEnabled(true);
    expect(m.services.debug.chips?.().map(c => c.name)).toEqual(['vdp', 'psg', 'ppi', 'slots', 'fdc']);
  });

  it('decodes a Graphics II setup', () => {
    const m = new MsxMachine('hx-10');
    vdpReg(m, 0, 0x02); vdpReg(m, 1, 0xE2); vdpReg(m, 2, 0x06); vdpReg(m, 3, 0xFF);
    vdpReg(m, 4, 0x03); vdpReg(m, 5, 0x36); vdpReg(m, 6, 0x07); vdpReg(m, 7, 0xF4);
    const vdp = chip(m, 'vdp');
    expect(vdp).toContain('mode: Graphics II, 256×192 bitmap (M1 0, M2 0, M3 1)');
    expect(vdp).toContain('16K VRAM, display on, frame interrupt enabled, sprites 16×16');
    expect(vdp).toMatch(/name table\s+0x1800/);
    expect(vdp).toMatch(/colour table\s+0x2000\s+address mask 0x1FFF/);
    expect(vdp).toMatch(/pattern generator\s+0x0000\s+address mask 0x1FFF/);
    expect(vdp).toMatch(/sprite attributes\s+0x1B00/);
    expect(vdp).toMatch(/sprite patterns\s+0x3800/);
    expect(vdp).toContain('backdrop 4 (dark blue)');
    expect(vdp).not.toContain('text colour');
  });

  it('lists sprites up to the &D0 terminator and shows the VRAM pointer', () => {
    const m = new MsxMachine('hx-10');
    vdpReg(m, 1, 0xC0); vdpReg(m, 5, 0x36);           // Graphics I, attributes at 0x1B00
    m.cpu.portOut(0x99, 0x00); m.cpu.portOut(0x99, 0x5B);   // write address 0x1B00
    for (const b of [0x10, 0x20, 0x04, 0x8F, 0xD0]) m.cpu.portOut(0x98, b);
    const vdp = chip(m, 'vdp');
    expect(vdp).toContain('sprites: 1 before a Y of 0xD0 ends the list');
    expect(vdp).toMatch(/0\s+y 0x10\s+x 0x20\s+pattern 0x04\s+colour 15 \(white\)\s+early clock/);
    expect(vdp).toContain('VRAM address 0x1B05');
    m.cpu.portOut(0x99, 0x12);
    expect(chip(m, 'vdp')).toContain('control port holds 0x12, expects the second byte');
  });

  it('shows the frame flag without clearing it', () => {
    const m = new MsxMachine('hx-10');
    vdpReg(m, 1, 0xE0);
    (m.vdp as Tms9918a).raiseFrameInterrupt();
    expect(chip(m, 'vdp')).toContain('status 0x80  frame interrupt');
    expect(chip(m, 'vdp')).toContain('INT line asserted');
    expect(m.vdp.readStatus() & 0x80).toBe(0x80);   // still set for the CPU's read
  });

  it('decodes text mode colours', () => {
    const m = new MsxMachine('hx-10');
    vdpReg(m, 1, 0xF0); vdpReg(m, 7, 0xF4);
    const vdp = chip(m, 'vdp');
    expect(vdp).toContain('mode: text, 40×24 characters of 6×8');
    expect(vdp).toContain('text colour 15 (white), backdrop 4 (dark blue)');
    expect(vdp).toContain('sprites: none in text mode');
  });

  it('decodes the PSG and its joystick ports', () => {
    const m = new MsxMachine('hx-10');
    psg(m, 0, 0xFE); psg(m, 1, 0x00); psg(m, 7, 0xB8); psg(m, 8, 0x10); psg(m, 15, 0x40);
    const dump = chip(m, 'psg');
    expect(dump).toMatch(/tone A\s+period 0x0FE\s+440\.4 Hz\s+tone on\s+noise off\s+envelope/);
    expect(dump).toMatch(/port A\s+0x\w\w\s+input\s+\(joystick input\)/);
    expect(dump).toMatch(/port B\s+0x40\s+output/);
    expect(dump).toContain('joystick port 2 selected, kana LED on');
  });

  it('decodes the PPI and the slot each page shows', () => {
    const m = new MsxMachine('hx-10');
    m.cpu.portOut(0xA8, 0xA0);   // pages 0-1 slot 0, pages 2-3 slot 2
    m.cpu.portOut(0xAA, 0x48);   // row 8, motor on, CAPS LED off
    const ppi = chip(m, 'ppi');
    expect(ppi).toContain('page 0 slot 0, page 1 slot 0, page 2 slot 2, page 3 slot 2');
    expect(ppi).toContain('keyboard row 8, cassette motor on, cassette out 0, CAPS LED off, key click 0');
    const slots = chip(m, 'slots');
    expect(slots).toMatch(/0x0000-0x3FFF\s+slot 0\s+BIOS and MSX BASIC ROM/);
    expect(slots).toMatch(/0x8000-0xBFFF\s+slot 2\s+RAM/);
    m.cpu.portOut(0xA8, 0xF0);   // pages 2-3 to slot 3, the empty rear connector
    expect(chip(m, 'slots')).toMatch(/0xC000-0xFFFF\s+slot 3\s+empty/);
  });

  it('adds the cartridge once one is in', () => {
    const m = new MsxMachine('hx-10');
    const rom = new Uint8Array(0x4000);
    rom[0] = 0x41; rom[1] = 0x42;   // "AB" header
    m.memory.insertCartridge(rom);
    expect(chip(m, 'cart')).toContain('16KB, mapper plain');
  });

  it('decodes the disk interface\'s latches and a SEEK then RESTORE through its registers', () => {
    const m = new MsxMachine('hx-10');
    const card = new Uint8Array(0x4000).fill(0xFF);
    card[0] = 0x41; card[1] = 0x42;
    m.loadDiskRom(card);
    m.setFloppyEnabled(true);
    m.loadDisk(blankMsxDisk(0xF9), 0);
    m.cpu.portOut(0xA8, 0xAC);                 // page 1 to slot 3 (the card), pages 2-3 RAM
    m.memory.writeByte(0x7FFD, 0xC0);          // drive A:, LED on, motor on
    m.memory.writeByte(0x7FFC, 0x01);          // side 1
    m.memory.writeByte(0x7FFB, 10);            // target track
    m.memory.writeByte(0x7FF8, 0x10);          // SEEK
    let d = chip(m, 'fdc');
    expect(d).toContain('side latch 0x7FFC 0x01 (side 1)');
    expect(d).toContain('drive latch 0x7FFD 0xC0: drive A: selected, in-use LED on, motor on');
    expect(d).toContain('last command 0x10 SEEK');
    expect(d).toContain('drive A: head on track 10, disc in');
    expect(d).toMatch(/track 0x0A \(10\)/);
    m.memory.writeByte(0x7FF8, 0x00);          // RESTORE
    d = chip(m, 'fdc');
    expect(d).toContain('last command 0x00 RESTORE');
    expect(d).toMatch(/status 0x\w\w {2}Type I: .*track 0/);
    expect(d).not.toContain('not ready');
    expect(d).toContain('flags 0x7FFF: INTRQ set');
    // A status read would drop INTRQ; the dump must not.
    chip(m, 'fdc');
    expect(m.memory.readByte(0x7FFF) & 0x80).toBe(0x80);
    m.memory.readByte(0x7FF8);
    expect(chip(m, 'fdc')).toContain('flags 0x7FFF: INTRQ clear');
  });
});
