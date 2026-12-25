import { describe, it, expect } from 'vitest';
import { Microdrive, microdriveChecksum, BLOCK_LEN, HEAD_LEN, MAX_SECTORS } from '@/machines/spectrum/peripherals/microdrive.ts';

/** Independent (non-production) checksum used to verify FORMAT/round-trip. */
function refChecksum(bytes: number[]): number {
  return bytes.reduce((a, b) => a + b, 0) % 255;
}

// ── ZX Microdrive checksum ───────────────────────────────────────────────
// The IF1 microdrive checksum is the 8-bit sum of the covered bytes taken
// modulo 255 (NOT 256). It therefore yields 0..254 and never 255 — the value
// the Interface 1 returns for a blank/corrupt block.
describe('microdriveChecksum', () => {
  it('sums small byte runs directly when below 255', () => {
    expect(microdriveChecksum(Uint8Array.of(1, 2, 3))).toBe(6);
  });

  it('a single 0xFF wraps to 0 (255 mod 255)', () => {
    expect(microdriveChecksum(Uint8Array.of(255))).toBe(0);
  });

  it('254 stays 254 — the largest legal checksum', () => {
    expect(microdriveChecksum(Uint8Array.of(254))).toBe(254);
  });

  it('a sum of exactly 255 wraps to 0, never 255', () => {
    expect(microdriveChecksum(Uint8Array.of(200, 55))).toBe(0);
  });

  it('wraps around 255 for sums above 255', () => {
    // 200 + 200 = 400; 400 mod 255 = 145.
    expect(microdriveChecksum(Uint8Array.of(200, 200))).toBe(145);
  });

  it('empty input is 0', () => {
    expect(microdriveChecksum(new Uint8Array(0))).toBe(0);
  });
});

// ── Cartridge data layer: FORMAT, load/save round-trip, write protect ────
describe('Microdrive cartridge', () => {
  it('starts empty (no cartridge inserted)', () => {
    const md = new Microdrive();
    expect(md.inserted).toBe(false);
    expect(md.numSectors).toBe(0);
  });

  it('format() lays down a full 254-sector cartridge of the right length', () => {
    const md = new Microdrive();
    md.format('test');
    expect(md.inserted).toBe(true);
    expect(md.numSectors).toBe(MAX_SECTORS);
    // 254 sectors × 543 + 1 write-protect byte.
    expect(md.toMDR().length).toBe(MAX_SECTORS * BLOCK_LEN + 1);
  });

  it('format() writes valid header blocks with unique sector numbers and correct HDCHK', () => {
    const md = new Microdrive();
    md.format('abc');
    const mdr = md.toMDR();
    const numbers = new Set<number>();
    for (let s = 0; s < MAX_SECTORS; s++) {
      const off = s * BLOCK_LEN;
      expect(mdr[off]).toBe(1);            // HDFLAG = header marker
      numbers.add(mdr[off + 1]);           // HDNUMB
      // HDNAME = 'abc' padded to 10 with spaces.
      const name = String.fromCharCode(...mdr.subarray(off + 4, off + 14));
      expect(name).toBe('abc' + ' '.repeat(7));
      // HDCHK covers bytes 0..13.
      const expected = refChecksum([...mdr.subarray(off, off + HEAD_LEN - 1)]);
      expect(mdr[off + HEAD_LEN - 1]).toBe(expected);
    }
    // Every sector number 1..254 present exactly once.
    expect(numbers.size).toBe(MAX_SECTORS);
    expect(Math.min(...numbers)).toBe(1);
    expect(Math.max(...numbers)).toBe(MAX_SECTORS);
  });

  it('format() writes record descriptors flagged empty with correct DESCHK', () => {
    const md = new Microdrive();
    md.format('x');
    const mdr = md.toMDR();
    for (let s = 0; s < MAX_SECTORS; s++) {
      const rec = s * BLOCK_LEN + HEAD_LEN; // record block start
      // RECLEN (bytes rec+2, rec+3) = 0 — an empty record.
      expect(mdr[rec + 2] | (mdr[rec + 3] << 8)).toBe(0);
      // DESCHK covers the 14 descriptor bytes rec..rec+13.
      const expected = refChecksum([...mdr.subarray(rec, rec + HEAD_LEN - 1)]);
      expect(mdr[rec + HEAD_LEN - 1]).toBe(expected);
    }
  });

  it('round-trips arbitrary cartridge bytes through load/save', () => {
    const sectors = 12;
    const raw = new Uint8Array(sectors * BLOCK_LEN + 1);
    for (let i = 0; i < raw.length; i++) raw[i] = (i * 7 + 3) & 0xff;
    raw[raw.length - 1] = 0; // not write protected
    const md = new Microdrive();
    md.loadMDR(raw);
    expect(md.numSectors).toBe(sectors);
    expect(md.writeProtected).toBe(false);
    expect([...md.toMDR()]).toEqual([...raw]);
  });

  it('reads the write-protect flag from the trailing byte', () => {
    const raw = new Uint8Array(3 * BLOCK_LEN + 1);
    raw[raw.length - 1] = 1; // write protected
    const md = new Microdrive();
    md.loadMDR(raw);
    expect(md.writeProtected).toBe(true);
  });

  it('knows its sector only while the motor runs with a cartridge in', () => {
    const md = new Microdrive();
    md.motorOn = true;
    expect(md.currentSector).toBe(-1);
    md.loadMDR(new Uint8Array(3 * BLOCK_LEN));
    expect(md.currentSector).toBe(0);
    for (let i = 0; i <= BLOCK_LEN; i++) md.readByte();
    expect(md.currentSector).toBe(1);
    md.motorOn = false;
    expect(md.currentSector).toBe(-1);
  });

  it('reads every byte of the loop in order and comes round again', () => {
    const raw = new Uint8Array(3 * BLOCK_LEN).map((_, i) => (i * 13 + 5) & 0xff);
    const md = new Microdrive();
    md.loadMDR(raw);
    md.motorOn = true;
    expect(raw.map(() => md.readByte())).toEqual(raw);
    expect(md.readByte()).toBe(raw[0]);
  });

  it('a block of 9 zeros and FF FF is not recognised, and one of 10 is', () => {
    // The ROM's PREAMBLE is ten 00 bytes and two FF bytes.
    const read = (zeros: number): number => {
      const md = new Microdrive();
      md.loadMDR(new Uint8Array(BLOCK_LEN).fill(0x33));
      md.motorOn = true;
      md.setHeads(true, true);
      for (const b of [...Array(zeros).fill(0), 0xff, 0xff, 0x77]) md.writeByte(b);
      md.setHeads(false, false);
      for (let i = 0; i < 528; i++) md.readByte(); // the record
      return md.readByte();                        // the header, if it is there
    };
    expect(read(9)).toBe(0x33);
    expect(read(10)).toBe(0x77);
  });

  it('a header only half written has a wrong checksum in the MDR file', () => {
    const md = new Microdrive();
    md.format('x');
    md.motorOn = true;
    md.setHeads(true, true);
    for (const b of [...Array(10).fill(0), 0xff, 0xff, 1, 9]) md.writeByte(b);
    md.setHeads(false, false);
    const mdr = md.toMDR();
    expect([mdr[0], mdr[1]]).toEqual([1, 9]);
    expect(mdr[14]).not.toBe(refChecksum([...mdr.subarray(0, 14)]));
    expect(md.modified).toBe(true);
  });

  it('eject and a new cartridge clear the modified flag', () => {
    const md = new Microdrive();
    md.format('x');
    md.motorOn = true;
    md.setHeads(true, false);
    md.writeByte(0);
    expect(md.modified).toBe(true);
    md.eject();
    expect(md.modified).toBe(false);
    expect(md.inserted).toBe(false);
    expect(md.readByte()).toBe(0xff);
  });
});
