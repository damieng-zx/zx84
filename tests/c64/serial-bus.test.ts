/**
 * The Commodore serial bus between a computer and its drives, with programs
 * written here in place of the ROMs.
 *
 * First, how soon a 1541 sees the C64 change a serial bus line, judged by the kind of
 * loader that depends on it: the C64 raises DATA once a byte and the drive,
 * polling for that in a seven-cycle loop, answers with four bit pairs timed by
 * cycle counting alone, with the instruction timing of the speeder in Mega
 * Starforce Remix.
 *
 * With the C64's write on cycle 0, it reads the pairs on cycles 14, 22, 30 and
 * 41. A drive that sees DATA high on its cycle d puts them out on d + 6, 14, 22
 * and 32, so at 1 MHz against 0.985 MHz d has to be over 0.2 and under 8.2 for
 * every pair to be the right one, while the poll spreads it over seven cycles.
 * A line that changed at once (d from 0) is too soon, and one that took two
 * cycles (d up to 9) too late. The 6526's data sheet gives its port pins up to
 * 960 ns from the write: one cycle.
 *
 * Second, that the lines are shared. They are open collector, so a drive reads
 * CLK or DATA as low when any device on the bus pulls it, another drive too.
 */

import { describe, it, expect } from 'vitest';
import { C64Machine } from '@/machines/c64/c64-machine.ts';
import type { CbmDriveModel } from '@/machines/shared/cbm/drive/drive-unit.ts';
import { Asm, OP } from '../snapshot/native-state-helpers.ts';

const NOP = 0xEA, TYA = 0x98, TAX = 0xAA, TXA = 0x8A, LSR = 0x4A, ASL = 0x0A;
const STX_ABS = 0x8E, LDX_ABS = 0xAE, EOR_ABS = 0x4D, ORA_IMM = 0x09, STA_ABS_Y = 0x99;
const PORT_B = 0x1800, CIA2_A = 0xDD00;

/** The drive: send the bytes 0-255, one for each time DATA goes high. */
function driveRom(): Uint8Array {
  const a = new Asm(0xE000);
  a.label('reset').b(OP.SEI, OP.LDX_IMM, 0xFF, OP.TXS);
  a.b(OP.LDA_IMM, 0x00).abs(OP.STA_ABS, PORT_B).b(OP.LDA_IMM, 0x1A).abs(OP.STA_ABS, 0x1802);
  a.b(OP.LDY_IMM, 0x00);
  a.label('next').b(TYA, TAX, OP.AND_IMM, 0x0F, OP.PHA, TXA, LSR, LSR, LSR, LSR);
  a.b(OP.LDX_IMM, 0x00).abs(STX_ABS, PORT_B);
  a.label('wait').abs(LDX_ABS, PORT_B).br(OP.BNE, 'wait');
  a.abs(OP.STA_ABS, PORT_B);
  a.b(ASL, OP.AND_IMM, 0x0F).abs(OP.STA_ABS, PORT_B);
  a.b(OP.PLA).abs(OP.STA_ABS, PORT_B);
  a.b(ASL, OP.AND_IMM, 0x0F, OP.INY).abs(OP.STA_ABS, PORT_B);
  a.br(OP.BNE, 'next');
  a.label('stop').abs(OP.JMP, 'stop');
  const rom = new Uint8Array(0x4000);
  rom.set(a.assemble(), 0x2000);
  rom[0x3FFC] = 0x00; rom[0x3FFD] = 0xE0;
  return rom;
}

/** The C64: ask for 256 bytes and keep them at $0400. */
function hostRom(): Uint8Array {
  const a = new Asm(0xE000);
  a.label('reset').b(OP.SEI, OP.LDX_IMM, 0xFF, OP.TXS);
  a.b(OP.LDA_IMM, 0x37, OP.STA_ZP, 0x01, OP.LDA_IMM, 0x2F, OP.STA_ZP, 0x00);
  a.b(OP.LDA_IMM, 0x0B).abs(OP.STA_ABS, 0xD011);          // display off: no bad lines
  a.b(OP.LDA_IMM, 0x03, OP.STA_ZP, 0xA5);
  a.b(OP.LDA_IMM, 0x23).abs(OP.STA_ABS, CIA2_A).b(OP.LDA_IMM, 0x3F).abs(OP.STA_ABS, 0xDD02);  // DATA low
  a.b(OP.LDY_IMM, 0x00);
  a.label('settle').b(NOP, NOP, NOP, NOP, OP.INY).br(OP.BNE, 'settle');
  a.label('byte').b(OP.LDX_IMM, 0x03, NOP, NOP, NOP, NOP, NOP, NOP, NOP, NOP);
  a.abs(STX_ABS, CIA2_A);                                  // DATA high, on cycle 0
  a.b(TXA, ORA_IMM, 0x20, TAX).abs(OP.LDA_ABS, 0x9917);
  a.abs(OP.LDA_ABS, CIA2_A);                               // cycle 14
  a.b(LSR, LSR).abs(EOR_ABS, CIA2_A);                      // 22
  a.b(LSR, LSR).abs(EOR_ABS, CIA2_A);                      // 30
  a.b(LSR, LSR, OP.EOR_ZP, 0xA5).abs(EOR_ABS, CIA2_A);     // 41
  a.abs(STX_ABS, CIA2_A);                                  // DATA low again
  a.abs(STA_ABS_Y, 0x0400).b(OP.INY).br(OP.BNE, 'byte');
  a.b(OP.LDA_IMM, 0x01, OP.STA_ZP, 0x02);
  a.label('stop').abs(OP.JMP, 'stop');
  const rom = new Uint8Array(0x5000);
  rom.set(a.assemble(), 0x2000);
  rom[0x3FFC] = 0x00; rom[0x3FFD] = 0xE0;
  return rom;
}

/** What the C64 makes of a byte sent whole. A set bit pulls its line low, and
 *  the port reads the line: CLK (bit 3 out) on bit 6, DATA (bit 1 out) on 7. */
function received(byte: number): number {
  const pins = (out: number): number => 0x03 | ((out & 8) ? 0 : 0x40) | ((out & 2) ? 0 : 0x80);
  const high = byte >> 4, low = byte & 0x0F;
  let v = pins(high) >> 2;
  v = (v ^ pins(high << 1)) >> 2;
  v = (v ^ pins(low)) >> 2;
  return v ^ 0x03 ^ pins(low << 1);
}

describe('a 1541 answering a loader with no handshake', () => {
  it('gets every bit pair out in time for the C64 to read it', () => {
    const m = new C64Machine('c64', null);
    m.loadROM(hostRom());
    m.installDrive(driveRom());
    m.reset();
    for (let i = 0; i < 5; i++) m.tick();
    expect(m.memory.ram[2], 'all 256 bytes were read').toBe(1);
    const sent = Array.from({ length: 256 }, (_, i) => i);
    const wrong = sent.filter(i => m.memory.ram[0x0400 + i] !== received(i));
    expect(wrong, 'bytes that arrived damaged').toEqual([]);
  });
});

/** A drive program that pulls the lines in `out`, then keeps what it reads of
 *  them at $0200. Port B is at `port`, its direction register at `ddr`. */
function lineRom(model: CbmDriveModel, out: number): Uint8Array {
  const [port, ddr] = model === '1581' ? [0x4001, 0x4003] : [0x1800, 0x1802];
  const a = new Asm(0xE000);
  a.label('reset').b(OP.SEI, OP.LDX_IMM, 0xFF, OP.TXS);
  a.b(OP.LDA_IMM, out).abs(OP.STA_ABS, port).b(OP.LDA_IMM, 0x0A).abs(OP.STA_ABS, ddr);
  a.label('look').abs(OP.LDA_ABS, port).b(OP.AND_IMM, 0x05).abs(OP.STA_ABS, 0x0200).abs(OP.JMP, 'look');
  const size = model === '1581' ? 0x8000 : 0x4000;
  const rom = new Uint8Array(size);
  rom.set(a.assemble(), size - 0x2000);
  rom[size - 4] = 0x00; rom[size - 3] = 0xE0;
  return rom;
}

describe('two drives on one bus', () => {
  // Port B: DATA out is bit 1 and reads on bit 0, CLK out is bit 3 and reads on bit 2.
  const LINES = [['no line', 0x00, 0x00], ['DATA', 0x02, 0x01], ['CLK', 0x08, 0x04]] as const;

  for (const [puller, reader] of [['1541', '1581'], ['1581', '1541']] as const) {
    it.each(LINES)(`a ${reader} sees a ${puller} pull %s`, (_line, out, seen) => {
      const m = new C64Machine('c64', null);
      m.loadROM(new Uint8Array(0x5000).fill(NOP));
      m.fitDrives([puller, reader]);
      m.installDriveRom(puller, lineRom(puller, out));
      m.installDriveRom(reader, lineRom(reader, 0x00));
      m.cia2.write(2, 0x3F);                 // the C64 lets go of all three lines
      m.cia2.write(0, 0x00);
      m.iec.reset();
      m.iec.syncTo(1000, m.timing.clockHz);
      const ram = (m.drives[1] as unknown as { ram: Uint8Array }).ram;
      expect(ram[0x0200]).toBe(seen);
    });
  }
});
