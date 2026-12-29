/**
 * ZX Interface 1 — shadow-ROM paging + microdrive drive-select chain.
 *
 * Paging: the 8KB IF1 ROM pages into 0x0000-0x1FFF on an
 * M1 opcode fetch at 0x0008 or 0x1708, and pages out on a fetch at 0x0700.
 * Only the bottom 8KB is overlaid; 0x2000-0x3FFF stays the Spectrum ROM.
 *
 * Drive select: a falling edge on COMMS CLK
 * (control port 0xEF bit 1) shifts the 8-stage motor-on chain, loading the
 * inverted COMMS DATA (bit 0) into stage 0. Exactly one drive's motor is on
 * during normal access.
 *
 * Tape: driven as the Interface 1 ROM drives it. The loops, counts and block
 * lengths come from its disassembly (SEL_DRIVE, SW_MOTOR, GET_M_BLK, OUT_M_BLK,
 * WR_BLK, READ_BLK, PREAMBLE). The write-protect line is from the ZX Interface 1
 * service manual, section 2.7.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Spectrum } from '@/machines/spectrum/spectrum.ts';
import { Interface1 } from '@/machines/spectrum/peripherals/interface1.ts';
import { Microdrive, BLOCK_LEN, MAX_SECTORS } from '@/machines/spectrum/peripherals/microdrive.ts';
import { SpectrumMemory } from '@/machines/spectrum/memory.ts';

describe('Interface1 — initial state', () => {
  it('starts disabled, not paged, no ROM, with 8 microdrives', () => {
    const if1 = new Interface1();
    expect(if1.enabled).toBe(false);
    expect(if1.pagedIn).toBe(false);
    expect(if1.romLoaded).toBe(false);
    expect(if1.drives.length).toBe(8);
    expect(if1.drives.every((d) => d instanceof Microdrive)).toBe(true);
  });

  it('loadROM accepts an 8KB image', () => {
    const if1 = new Interface1();
    if1.loadROM(new Uint8Array(8192).map((_, i) => i & 0xff));
    expect(if1.romLoaded).toBe(true);
    expect(if1.rom[0]).toBe(0);
    expect(if1.rom[8191]).toBe(8191 & 0xff);
  });
});

describe('Interface1 — port decode', () => {
  let if1: Interface1;
  beforeEach(() => { if1 = new Interface1(); });

  it('matches the microdrive data (0xE7), control (0xEF) and RS232 (0xF7) ports by low byte', () => {
    expect(if1.matchPort(0xe7)).toBe(true);
    expect(if1.matchPort(0xef)).toBe(true);
    expect(if1.matchPort(0xf7)).toBe(true);
    expect(if1.matchPort(0xfee7)).toBe(true); // high byte ignored
  });

  it('idle RS-232 / ZX Net port reads RXD (b7) and Net (b0) low', () => {
    // The IF1 ROM's RS-232 receiver (0x0BAF: IN A,(F7); RLCA; JR NC) waits for
    // bit 7 high as the start bit, and its ZX Net routine (0x0FCC: IN A,(F7);
    // RRCA; RET C) treats bit 0 high as a busy line. Idle must be low on both.
    const v = if1.readPort(0xf7);
    expect(v & 0x80).toBe(0);
    expect(v & 0x01).toBe(0);
  });

  it('does not match unrelated ports', () => {
    expect(if1.matchPort(0xfe)).toBe(false);
    expect(if1.matchPort(0x1f)).toBe(false);
    expect(if1.matchPort(0xfffd)).toBe(false);
  });
});

describe('Interface1 — shadow ROM paging', () => {
  function makeMem(): SpectrumMemory {
    const mem = new SpectrumMemory('zx48k');
    mem.romPages[0].fill(0x99);            // whole Spectrum ROM = 0x99
    mem.romPages[0][0x0000] = 0xAA;        // a low-half marker
    mem.romPages[0][0x2000] = 0xC3;        // an upper-half marker
    // Re-establish slot 0 from the (now-populated) ROM page.
    mem.restoreSlot0();
    return mem;
  }

  it('checkM1Page pages the IF1 ROM in at 0x0008', () => {
    const mem = makeMem();
    const if1 = new Interface1();
    if1.rom.fill(0x11);
    if1.romLoaded = true;

    if1.checkM1Page(0x0008, mem);
    expect(if1.pagedIn).toBe(true);
    expect(mem.readByte(0x0000)).toBe(0x11);  // IF1 ROM low half
    expect(mem.readByte(0x2000)).toBe(0xC3);  // Spectrum ROM upper half preserved
  });

  it('does NOT page out inside checkM1Page at 0x0700 — that must happen AFTER the RET there runs', () => {
    // The IF1 ROM byte at 0x0700 is a RET (the clean exit); it must be fetched
    // and executed from the IF1 ROM, so checkM1Page (which runs BEFORE the
    // instruction) must leave the IF1 paged in. Paging out here was the bug
    // that made CAT fall into Spectrum-ROM garbage. The frame loop pages out
    // after the instruction via shouldPageOut()/pageOut().
    const mem = makeMem();
    const if1 = new Interface1();
    if1.rom.fill(0x11);
    if1.rom[0x0700] = 0xC9;   // RET, as in the real IF1 ROM
    if1.romLoaded = true;
    if1.checkM1Page(0x0008, mem);          // page in
    expect(if1.pagedIn).toBe(true);

    if1.checkM1Page(0x0700, mem);          // pre-instruction: must NOT page out
    expect(if1.pagedIn).toBe(true);
    expect(mem.readByte(0x0700)).toBe(0xC9); // the RET is still the IF1 ROM's
    expect(if1.shouldPageOut(0x0700)).toBe(true);

    if1.pageOut(mem);                       // frame loop does this AFTER the RET
    expect(if1.pagedIn).toBe(false);
    expect(mem.readByte(0x0000)).toBe(0xAA); // original Spectrum ROM restored
  });

  it('shouldPageOut is only true at 0x0700 while paged in', () => {
    const if1 = new Interface1();
    expect(if1.shouldPageOut(0x0700)).toBe(false); // not paged in
    if1.pagedIn = true;
    expect(if1.shouldPageOut(0x0700)).toBe(true);
    expect(if1.shouldPageOut(0x0008)).toBe(false);
  });

  it('also pages in at 0x1708 (channel handler)', () => {
    const mem = makeMem();
    const if1 = new Interface1();
    if1.romLoaded = true;
    if1.checkM1Page(0x1708, mem);
    expect(if1.pagedIn).toBe(true);
  });

  it('ignores other fetch addresses', () => {
    const mem = makeMem();
    const if1 = new Interface1();
    if1.romLoaded = true;
    if1.checkM1Page(0x0009, mem);
    if1.checkM1Page(0x1234, mem);
    expect(if1.pagedIn).toBe(false);
  });

  it('does not page in when no ROM is loaded', () => {
    const mem = makeMem();
    const if1 = new Interface1();
    if1.checkM1Page(0x0008, mem);
    expect(if1.pagedIn).toBe(false);
  });
});

describe('Interface1 — drive-select chain', () => {
  let if1: Interface1;
  beforeEach(() => { if1 = new Interface1(); });

  /** Pulse a COMMS CLK falling edge carrying the given COMMS DATA bit. */
  function clock(dataBit: number): void {
    if1.writeControl(0x02 | dataBit);  // CLK high
    if1.writeControl(0x00 | dataBit);  // CLK low → falling edge shifts the chain
  }

  it('a single motor-on pulse selects drive 1 (stage 0)', () => {
    clock(0);                       // COMMS DATA = 0 → motor-on into stage 0
    expect(if1.drives[0].motorOn).toBe(true);
    expect(if1.drives.slice(1).some((d) => d.motorOn)).toBe(false);
  });

  it('shifting the motor-on bit along selects successive drives', () => {
    clock(0);                       // drive 1 on
    clock(1);                       // shift: stage0→stage1, new stage0 = off
    expect(if1.drives[0].motorOn).toBe(false);
    expect(if1.drives[1].motorOn).toBe(true);
  });

  it('reset clears all drive selection and paging', () => {
    clock(0);
    if1.pagedIn = true;
    if1.reset();
    expect(if1.drives.every((d) => !d.motorOn)).toBe(true);
    expect(if1.pagedIn).toBe(false);
  });
});

const DATA = 0xE7, CONTROL = 0xEF;
/** Control values the ROM uses: at rest, erase on, erase and write on. */
const REST = 0xEE, ERASE = 0xE6, WRITE = 0xE2;
/** GAP and SYNC in the status port. */
const GAP = 4, SYNC = 2;
const PREAMBLE = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xFF, 0xFF];

/** SW_MOTOR: eight clock pulses, the state of drive 8 first. 0 stops them all. */
function selectDrive(if1: Interface1, drive: number): void {
  for (let d = 8; d >= 1; d--) {
    if1.writePort(CONTROL, d === drive ? 0xEE : 0xEF);
    if1.writePort(CONTROL, d === drive ? 0xEC : 0xED);
  }
  if1.writePort(CONTROL, REST);
}

/** GET_M_BLK: GAP high 8 times running, low 6 times running, then SYNC low
 *  within 60 reads. `tries` is the ROM's count of failures (500 for a record). */
function findBlock(if1: Interface1, tries = 500): boolean {
  const run = (level: number, count: number): boolean => {
    for (let n = 0; n < count;) {
      if ((if1.readPort(CONTROL) & GAP) === level) n++;
      else { n = 0; if (--tries === 0) return false; }
    }
    return true;
  };
  for (;;) {
    if (!run(GAP, 8) || !run(0, 6)) return false;
    for (let n = 0; n < 60; n++) if (!(if1.readPort(CONTROL) & SYNC)) return true;
  }
}

function readBytes(if1: Interface1, count: number): number[] {
  return Array.from({ length: count }, () => if1.readPort(DATA));
}

/** SEND_BLK and OUT_M_BLK: erase on, write a block, erase off. */
function writeBlock(if1: Interface1, bytes: number[]): void {
  if1.writePort(CONTROL, ERASE);
  if1.writePort(CONTROL, WRITE);
  for (const b of bytes) if1.writePort(DATA, b);
  if1.writePort(CONTROL, ERASE);
  if1.writePort(CONTROL, REST);
}

/** A cartridge whose every header says its sector, and every record too. */
function numbered(sectors: number): Uint8Array {
  const raw = new Uint8Array(sectors * BLOCK_LEN + 1);
  for (let i = 0; i < sectors; i++) {
    raw.fill(0x10 + i, i * BLOCK_LEN, i * BLOCK_LEN + 15);
    raw.fill(0x80 + i, i * BLOCK_LEN + 15, (i + 1) * BLOCK_LEN);
  }
  return raw;
}

describe('Interface1 — the ROM\'s drive selection', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('starts drive %i alone, and 0 stops it', (n) => {
    const if1 = new Interface1();
    selectDrive(if1, 5);
    selectDrive(if1, n);
    expect(if1.drives.map((d) => d.motorOn)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((d) => d === n));
    expect(if1.anyMotorOn).toBe(true);
    selectDrive(if1, 0);
    expect(if1.anyMotorOn).toBe(false);
  });

  it('reads the cartridge in the selected drive and leaves the others where they are', () => {
    const if1 = new Interface1();
    if1.drives[0].loadMDR(numbered(2));
    if1.drives[2].loadMDR(numbered(5).map((b) => b ^ 0x40));
    selectDrive(if1, 3);
    expect(readBytes(if1, 1)).toEqual([0x50]);
    expect(if1.drives[0].currentSector).toBe(-1);
    selectDrive(if1, 1);
    expect(readBytes(if1, 1)).toEqual([0x10]);
  });
});

describe('Interface1 — data transfer across the selected drive', () => {
  let if1: Interface1;
  beforeEach(() => {
    if1 = new Interface1();
    if1.drives[0].loadMDR(numbered(4));
    selectDrive(if1, 1);
  });

  it('the data port waits out a gap and gives the first byte of the next block', () => {
    expect(readBytes(if1, 16)).toEqual([...Array(15).fill(0x10), 0x80]);
  });

  it('an idle bus (no drive selected) reads 0xFF, with GAP and SYNC high', () => {
    selectDrive(if1, 0);
    expect(if1.readData()).toBe(0xff);
    expect(if1.readStatus() & (GAP | SYNC)).toBe(GAP | SYNC);
  });

  it('header, record and next header come in turn, and the loop comes round', () => {
    const seen: number[] = [];
    for (let i = 0; i < 9; i++) {
      expect(findBlock(if1)).toBe(true);
      seen.push(readBytes(if1, i & 1 ? 528 : 15).at(-1)!);
    }
    expect(seen).toEqual([0x10, 0x80, 0x11, 0x81, 0x12, 0x82, 0x13, 0x83, 0x10]);
  });

  it('a record left after its descriptor passes by, and the next header follows', () => {
    findBlock(if1); readBytes(if1, 15);
    findBlock(if1); readBytes(if1, 15);     // G_RDES reads only 15 bytes of it
    expect(findBlock(if1)).toBe(true);
    expect(readBytes(if1, 1)).toEqual([0x11]);
  });

  it('the tape moves on for a program that only watches the status port', () => {
    const sectors = new Set<number>();
    for (let i = 0; i < 2000; i++) { if1.readPort(CONTROL); sectors.add(if1.drives[0].currentSector); }
    expect([...sectors].sort()).toEqual([0, 1, 2, 3]);
  });

  it('without a cartridge there is no end to the gap (the ROM looks 5000 times)', () => {
    selectDrive(if1, 2);
    for (let i = 0; i < 5000; i++) expect(if1.readPort(CONTROL) & GAP).toBe(GAP);
    expect(if1.readPort(DATA)).toBe(0xff);
  });

  it('counts accesses only while a drive runs', () => {
    if1.accesses = 0;
    readBytes(if1, 3);
    expect(if1.accesses).toBe(3);
    selectDrive(if1, 0);
    readBytes(if1, 3);
    expect(if1.accesses).toBe(3);
  });
});

describe('Interface1 — writing', () => {
  let if1: Interface1;
  let md: Microdrive;
  /** What the ROM sends for a record: preamble, 528 bytes, 3 more. */
  const record = [...PREAMBLE, ...Array.from({ length: 531 }, (_, i) => i % 251)];
  beforeEach(() => {
    if1 = new Interface1();
    md = if1.drives[0];
    md.loadMDR(numbered(4));
    selectDrive(if1, 1);
  });

  /** Wait for the header of a sector, then write what follows it. */
  function writeRecordAfter(sector: number, bytes: number[]): void {
    do findBlock(if1); while (readBytes(if1, 15)[0] !== 0x10 + sector);
    writeBlock(if1, bytes);
  }

  it('a record written after a header replaces the record of that sector only', () => {
    expect(md.modified).toBe(false);
    writeRecordAfter(2, record);
    const want = numbered(4);
    want.set(record.slice(12, 12 + 528), 2 * BLOCK_LEN + 15);
    expect(md.toMDR()).toEqual(want);
    expect(md.modified).toBe(true);
    // The tape is now in the gap before the next header.
    expect(findBlock(if1)).toBe(true);
    expect(readBytes(if1, 1)).toEqual([0x13]);
  });

  it('FORMAT\'s test record is longer than a sector and can be read to byte 627', () => {
    writeRecordAfter(0, [...PREAMBLE, ...Array(15).fill(0xAA), ...Array(614).fill(0xFC)]);
    for (let i = 0; i < 3; i++) { findBlock(if1); readBytes(if1, 15); findBlock(if1); readBytes(if1, 15); }
    findBlock(if1); readBytes(if1, 15);
    expect(findBlock(if1)).toBe(true);
    expect(readBytes(if1, 627)).toEqual([...Array(15).fill(0xAA), ...Array(612).fill(0xFC)]);
    expect(md.toMDR().length).toBe(4 * BLOCK_LEN + 1);
  });

  it('with no zeros in the preamble a block has a signal but never SYNC', () => {
    writeRecordAfter(3, [...Array(12).fill(0x11), ...record.slice(12)]);
    for (let i = 0; i < 7; i++) { findBlock(if1); readBytes(if1, 15); }
    // Head in the gap before the damaged record.
    let low = 0;
    while (if1.readPort(CONTROL) & GAP);
    for (;;) {
      const status = if1.readPort(CONTROL);
      if (status & GAP) break;
      low++;
      expect(status & SYNC).toBe(SYNC);
    }
    expect(low).toBeGreaterThan(6);
    expect(findBlock(if1)).toBe(true);
    expect(readBytes(if1, 1)).toEqual([0x10]);
  });

  it('a block erased and not written is part of the gap', () => {
    if1.writePort(CONTROL, ERASE);
    for (let i = 0; i < 5000; i++) if1.readPort(CONTROL);
    if1.writePort(CONTROL, REST);
    for (let i = 0; i < 5000; i++) expect(if1.readPort(CONTROL) & GAP).toBe(GAP);
    expect(md.modified).toBe(true);
  });

  it('starts at a header after the motor starts, wherever it stopped', () => {
    readBytes(if1, 20);                     // into the record of sector 0
    selectDrive(if1, 0);
    selectDrive(if1, 1);
    const header = [...PREAMBLE, ...Array(18).fill(0x55)];
    writeBlock(if1, header);                // as FORMAT does, without looking
    expect([...md.toMDR().subarray(BLOCK_LEN, BLOCK_LEN + 16)]).toEqual([...Array(15).fill(0x55), 0x81]);
  });

  it('ignores the data port while the head is set to read', () => {
    for (const b of record) if1.writePort(DATA, b);
    expect(md.toMDR()).toEqual(numbered(4));
    expect(md.modified).toBe(false);
  });

  it('a cartridge without its tab reads WR PROT low and cannot be written or erased', () => {
    expect(if1.readPort(CONTROL) & 1).toBe(1);
    md.writeProtected = true;
    expect(if1.readPort(CONTROL) & 1).toBe(0);
    const before = md.toMDR();
    writeRecordAfter(1, record);
    if1.writePort(CONTROL, ERASE);
    for (let i = 0; i < 1000; i++) if1.readPort(CONTROL);
    if1.writePort(CONTROL, REST);
    expect(md.toMDR()).toEqual(before);
    expect(md.modified).toBe(false);
  });

  it('WR PROT is low with no cartridge, and with no drive selected', () => {
    selectDrive(if1, 2);
    expect(if1.readPort(CONTROL) & 1).toBe(0);
    selectDrive(if1, 0);
    expect(if1.readPort(CONTROL) & 1).toBe(0);
  });
});

// ── The real ROMs ─────────────────────────────────────────────────────────
// Skipped when the ROMs are not in the MCP server's cache.
const ROM_DIR = process.env.SPECTRUM_ROM_DIR ?? resolve(__dirname, '../../mcp/.cache');
const ROM_48 = resolve(ROM_DIR, 'sinclair/48.rom');
const ROM_IF1 = resolve(ROM_DIR, 'sinclair/if1-2.rom');

const T = {
  FORMAT: '\xD0', ERASE: '\xD2', VERIFY: '\xD6', CAT: '\xCF', NEW: '\xE6', LOAD: '\xEF',
  PRINT: '\xF5', RUN: '\xF7', SAVE: '\xF8', CLS: '\xFB',
};

class Basic {
  readonly s = new Spectrum('zx48k', null);

  constructor() {
    const { s } = this;
    s.start = async () => {};
    s.loadROM(new Uint8Array(readFileSync(ROM_48)));
    s.interface1.loadROM(new Uint8Array(readFileSync(ROM_IF1)));
    s.interface1.enabled = true;
    s.reset();
    s.runUntil(150);
  }

  private peek(addr: number): number { return this.s.memory.readByte(addr); }

  /** Hand the editor key codes through LAST_K (5C08) and FLAGS bit 5 (5C3B). */
  private type(codes: string): void {
    for (const c of codes) {
      for (let n = 0; this.peek(0x5C3B) & 0x20; n++) {
        if (n > 500) throw new Error('the editor stopped taking keys');
        this.s.runUntil(1);
      }
      this.s.memory.writeByte(0x5C08, c.charCodeAt(0));
      this.s.memory.writeByte(0x5C3B, this.peek(0x5C3B) | 0x20);
    }
  }

  new(): void {
    this.type(`${T.NEW}\r`);
    this.s.runUntil(150);
  }

  /** Enter a line, wait for the editor again and return the screen's lines. */
  run(line: string): string[] {
    this.type(`${line}\r`);
    let idle = 0;
    for (let n = 0; idle < 10; n++) {
      if (n > 5000) throw new Error(`no end to the command:\n${this.screen().join('\n')}`);
      this.s.runUntil(1);
      idle = !this.s.interface1.anyMotorOn && this.s.cpu.iff1 && !(this.peek(0x5C3B) & 0x20) ? idle + 1 : 0;
    }
    return this.screen();
  }

  private screen(): string[] {
    const mem = this.s.memory.snapshot();
    const lines: string[] = [];
    for (let row = 0; row < 24; row++) {
      let line = '';
      for (let col = 0; col < 32; col++) {
        const at = 0x4000 | (row & 0x18) << 8 | (row & 7) << 5 | col;
        let code = 32;
        while (code < 128 && ![0, 1, 2, 3, 4, 5, 6, 7].every(
          (y) => mem[at | y << 8] === mem[0x3D00 + (code - 32) * 8 + y])) code++;
        line += code < 128 ? String.fromCharCode(code) : '?';
      }
      if (line.trim()) lines.push(line.trim());
    }
    return lines;
  }
}

describe.skipIf(!existsSync(ROM_48) || !existsSync(ROM_IF1))('Interface1 — BASIC with the real ROMs', { timeout: 60_000 }, () => {
  // The free space CAT prints is half the free sectors, rounded down.
  it('CAT, SAVE, NEW, LOAD, VERIFY and ERASE', () => {
    const basic = new Basic();
    basic.s.interface1.drives[0].format('cart');
    expect(basic.run(`${T.CAT}1`)).toEqual(['cart', '127', '0 OK, 0:1']);
    basic.run(`10 ${T.PRINT}"HELLO"`);
    expect(basic.run(`${T.SAVE}*"m";1;"x"`).at(-1)).toBe('0 OK, 0:1');
    expect(basic.run(`${T.CLS}:${T.CAT}1`)).toEqual(['cart', 'x', '126', '0 OK, 0:2']);
    basic.new();
    expect(basic.run(`${T.LOAD}*"m";1;"x"`)).toEqual(['0 OK, 0:1']);
    expect(basic.run(`${T.VERIFY}*"m";1;"x"`)).toEqual(['0 OK, 0:1']);
    expect(basic.run(T.RUN)).toEqual(['HELLO', '0 OK, 10:1']);
    expect(basic.run(`${T.CLS}:${T.ERASE}"m";1;"x"`)).toEqual(['0 OK, 0:2']);
    expect(basic.run(`${T.CLS}:${T.CAT}1`)).toEqual(['cart', '127', '0 OK, 0:2']);
    expect(basic.run(`${T.CLS}:${T.LOAD}*"m";1;"x"`)).toEqual(['File not found, 0:2']);
  });

  it('FORMAT, whose map loses the first sector as there is no sector 255', () => {
    const basic = new Basic();
    basic.s.interface1.drives[0].loadMDR(new Uint8Array(MAX_SECTORS * BLOCK_LEN));
    expect(basic.run(`${T.FORMAT}"m";1;"y"`)).toEqual(['0 OK, 0:1']);
    expect(basic.run(`${T.CLS}:${T.CAT}1`)).toEqual(['y', '126', '0 OK, 0:2']); // 253 free
    // It survives a trip through an MDR file.
    basic.s.interface1.drives[1].loadMDR(basic.s.interface1.drives[0].toMDR());
    expect(basic.run(`${T.CLS}:${T.CAT}2`)).toEqual(['y', '126', '0 OK, 0:2']);
  });

  it('reports an empty drive and a protected cartridge', () => {
    const basic = new Basic();
    const drive = basic.s.interface1.drives[0];
    drive.format('cart');
    drive.writeProtected = true;
    const before = drive.toMDR();
    expect(basic.run(`${T.CAT}2`)).toEqual(['Microdrive not present, 0:1']);
    for (const cmd of [`${T.SAVE}*`, T.ERASE, T.FORMAT]) {
      expect(basic.run(`${cmd}"m";1;"x"`)).toEqual(["Drive 'write' protected, 0:1"]);
    }
    expect(drive.toMDR()).toEqual(before);
  });
});
