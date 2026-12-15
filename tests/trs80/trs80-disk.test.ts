/**
 * TRS-80 Model I disks: the JV1, JV3 and DMK codecs, the FD1771's address
 * marks, the Expansion Interface, and LDOS booting through the real ROM.
 *
 * Where the expectations come from:
 *   - JV1 and JV3: Tim Mann's "TRS-80 disk image formats" (the JV3 header
 *     block of 2901 three-byte entries, write-protect byte at 0x21FF, the
 *     flag bits, sizes coded `size ^ 1` in use and `size ^ 2` free, free
 *     entries keeping their data block, a second header block after the
 *     first block's data). JV1: 10 single-density 256-byte sectors a track,
 *     sectors 0-9, and the directory on track 17 read with an FA mark.
 *   - DMK: David Keil's format as xtrs documents it (16-byte header, 64
 *     IDAM pointers a track with bit 15 marking MFM, FM bytes stored twice
 *     unless option bit 6 or 7 is set) and the IBM CRC-16/CCITT over the
 *     address mark (after three A1s in MFM) and the field.
 *   - FD1771: the WD datasheet for the command bits (write a1 a0 picking FB,
 *     FA, F9, F8), and Tim Mann's note that real 1771s report the read mark in
 *     status bits 6-5 as FB 00, FA 01, F9 10, F8 11 (the datasheet's table is
 *     transposed). FD179x: one record-type bit (5), set for F8/F9.
 *   - Expansion Interface: the Model I Technical Reference Handbook (37E0
 *     latch with the clock in bit 7 and the FDC's INTRQ in bit 6, a 40 Hz
 *     clock, drive select bits 0-3, the FD1771 at 37EC-37EF, RAM to FFFF).
 *
 * The ROM tests need mcp/.cache/trs80/level2.rom; the LDOS tests also need
 * mcp/.cache/trs80/dl-ldos/ld1-531.dsk and ld1x-531.dsk (LDOS 5.3.1 from
 * tim-mann.org). Each skips without its files.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WD179x } from '@/cores/wd179x.ts';
import type { DskImage, DskSector, DskTrack } from '@/media/floppy/disk-image.ts';
import { sectorDam, setSectorDam } from '@/media/floppy/disk-image.ts';
import {
  detectTrs80Disk, fitsJv1, parseJv1, parseJv3, serializeJv1, serializeJv3,
} from '@/media/floppy/trs80-jv.ts';
import { parseDmk } from '@/media/floppy/dmk.ts';
import { Trs80Expansion } from '@/machines/trs80/expansion.ts';
import { Trs80Machine } from '@/machines/trs80/trs80-machine.ts';
import { parseTrs80Disk } from '@/machines/trs80/services/disks.ts';
import { TRS80_M1_CPU_CLOCK } from '@/machines/trs80/constants.ts';
import { trs80ScreenText } from '@/ocr/trs80.ts';

const CACHE = join(import.meta.dirname, '../../mcp/.cache/trs80');
const ROM_PATH = process.env.TRS80_ROM ?? join(CACHE, 'level2.rom');
const LDOS = join(CACHE, 'dl-ldos/ld1-531.dsk');
const LDOS_EXTRA = join(CACHE, 'dl-ldos/ld1x-531.dsk');

const ascii = (s: string) => Array.from(s, c => c.charCodeAt(0));

/** CRC-16/CCITT-FALSE: polynomial 1021, initial FFFF, no reflection. */
function crc16(bytes: readonly number[]): number {
  let crc = 0xFFFF;
  for (const b of bytes) {
    for (let i = 7; i >= 0; i--) {
      const bit = ((b >> i) & 1) ^ (crc >> 15);
      crc = ((crc << 1) & 0xFFFF) ^ (bit ? 0x1021 : 0);
    }
  }
  return crc;
}

const fill = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => f(i) & 0xFF);

// ── JV1 ─────────────────────────────────────────────────────────────────────

describe('JV1', () => {
  /** Tracks of 10 × 256-byte sectors whose bytes say where they are. */
  const jv1 = (tracks: number) => Uint8Array.from(
    fill(tracks * 2560, i => (Math.floor(i / 2560) * 16 + Math.floor((i % 2560) / 256)) ^ (i & 0xFF)));

  it('reads 10 single-density sectors, 0-9, a track, with track 17 marked FA', () => {
    const img = parseJv1(jv1(35))!;
    const t5 = img.tracks[5][0]!;
    expect(t5.encoding).toBe('fm');
    expect(t5.sectors.map(s => s.r)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const s3 = t5.sectors[3];
    expect([s3.c, s3.h, s3.n, s3.data.length]).toEqual([5, 0, 1, 256]);
    expect(s3.data[0]).toBe(5 * 16 + 3);
    expect(s3.data[7]).toBe((5 * 16 + 3) ^ 7);
    expect(img.tracks[17][0]!.sectors.every(s => sectorDam(s) === 0xFA)).toBe(true);
    expect(img.tracks[16][0]!.sectors.every(s => sectorDam(s) === 0xFB)).toBe(true);
    expect(img.tracks[18][0]!.sectors.every(s => sectorDam(s) === 0xFB)).toBe(true);
  });

  it('pads a short image to 40 formatted tracks and trims them again on save', () => {
    // LDOS's second disk is 32 tracks: a DOS that formats 35 or 40 must find
    // the rest of the disk formatted (E5) rather than missing.
    const data = jv1(32);
    const img = parseJv1(data)!;
    expect(img.numTracks).toBe(40);
    const t39 = img.tracks[39][0]!;
    expect(t39.sectors).toHaveLength(10);
    expect(t39.sectors.every(s => s.data.every(b => b === 0xE5))).toBe(true);
    expect(fitsJv1(img)).toBe(true);
    expect(Array.from(serializeJv1(img))).toEqual(Array.from(data));
  });

  it('keeps a written track past the original end when saving', () => {
    const img = parseJv1(jv1(32))!;
    img.tracks[34][0]!.sectors[9].data.fill(0x11);
    const out = serializeJv1(img);
    expect(out.length).toBe(35 * 2560);
    expect(out[34 * 2560 + 9 * 256]).toBe(0x11);
    expect(out[33 * 2560]).toBe(0xE5);
  });

  it('refuses a file that is not whole 256-byte sectors', () => {
    expect(parseJv1(new Uint8Array(2560 + 128))).toBeNull();
    expect(parseJv1(new Uint8Array(0))).toBeNull();
  });

  it('does not save as JV1 a disk JV1 cannot describe', () => {
    const img = parseJv1(jv1(35))!;
    setSectorDam(img.tracks[3][0]!.sectors[2], 0xF8);
    expect(fitsJv1(img)).toBe(false);
    const crc = parseJv1(jv1(35))!;
    crc.tracks[3][0]!.sectors[2].st2 |= 0x20;
    expect(fitsJv1(crc)).toBe(false);
  });
});

// ── JV3 ─────────────────────────────────────────────────────────────────────

const JV3_HEADERS = 2901;
const JV3_DATA = JV3_HEADERS * 3 + 1;   // 0x2200

/** A JV3 file: header entries `[track, sector, flags]` and their data blocks. */
function jv3(entries: { h: [number, number, number]; data: number[] }[], wp = 0xFF): Uint8Array {
  const head = new Array<number>(JV3_DATA).fill(0xFF);
  entries.forEach((e, i) => head.splice(i * 3, 3, ...e.h));
  head[JV3_DATA - 1] = wp;
  return Uint8Array.from([...head, ...entries.flatMap(e => e.data)]);
}

const SD_FB = fill(256, i => i);
const SD_FA = fill(256, i => 255 - i);
const SD_F8 = fill(256, i => i * 3);
const FREE_128 = fill(128, () => 0xEE);
const DD_F8 = fill(512, i => i * 7 + 1);

/** Track 0 side 0: three SD sectors (FB, FA, and F8 with a CRC error); a
 *  free 128-byte entry between; track 1 side 1: a DD F8 512-byte sector. */
const JV3_ENTRIES: { h: [number, number, number]; data: number[] }[] = [
  { h: [0, 0, 0x00], data: SD_FB },                 // SD, FB, 256 (1 ^ 1 = 0)
  { h: [0, 1, 0x20], data: SD_FA },                 // SD, FA
  { h: [0xFF, 0xFF, 0xFE], data: FREE_128 },        // free: 128 (0 ^ 2 = 2)
  { h: [0, 2, 0x68], data: SD_F8 },                 // SD, F8, CRC error
  { h: [1, 1, 0xB3], data: DD_F8 },                 // DD, F8, side 1, 512 (2 ^ 1 = 3)
];

describe('JV3', () => {
  it('reads density, marks, sides, sizes and CRC errors from the flags', () => {
    const { image, writeProtected } = parseJv3(jv3(JV3_ENTRIES))!;
    expect(writeProtected).toBe(false);
    expect([image.numTracks, image.numSides]).toEqual([2, 2]);
    const t0 = image.tracks[0][0]!;
    expect(t0.encoding).toBe('fm');
    expect(t0.sectors.map(s => [s.r, s.n, sectorDam(s)])).toEqual([[0, 1, 0xFB], [1, 1, 0xFA], [2, 1, 0xF8]]);
    // The free entry's data block is skipped, not read as sector 2's data.
    expect(Array.from(t0.sectors[2].data)).toEqual(SD_F8);
    expect(t0.sectors[2].st2 & 0x20).toBe(0x20);
    expect(t0.sectors[0].st2 & 0x20).toBe(0);
    expect(image.tracks[0][1]).toBeNull();
    expect(image.tracks[1][0]).toBeNull();
    const t1 = image.tracks[1][1]!;
    expect(t1.encoding).toBe('mfm');
    const dd = t1.sectors[0];
    expect([dd.c, dd.h, dd.r, dd.n, sectorDam(dd)]).toEqual([1, 1, 1, 2, 0xF8]);
    expect(Array.from(dd.data)).toEqual(DD_F8);
  });

  it('reads the write-protect byte: 00 protected, FF not', () => {
    expect(parseJv3(jv3(JV3_ENTRIES, 0x00))!.writeProtected).toBe(true);
  });

  it('gives the single-density marks codes 00 FB, 20 FA, 40 F9, 60 F8', () => {
    const marks = [0x00, 0x20, 0x40, 0x60].map((f, r) => ({ h: [0, r, f] as [number, number, number], data: fill(256, () => r) }));
    const { image } = parseJv3(jv3(marks))!;
    expect(image.tracks[0][0]!.sectors.map(sectorDam)).toEqual([0xFB, 0xFA, 0xF9, 0xF8]);
  });

  it('reads a second header block after the first block\'s data', () => {
    const first = fill(JV3_HEADERS, i => i).map((_, i) => ({
      h: [Math.floor(i / 29), i % 29, 0x01] as [number, number, number],   // SD FB 128 (0 ^ 1)
      data: fill(128, () => i),
    }));
    const second = jv3([{ h: [100, 1, 0x00], data: fill(256, () => 0x77) }], 0xFF);
    const data = Uint8Array.from([...jv3(first), ...second]);
    const { image } = parseJv3(data)!;
    expect(image.numTracks).toBe(101);
    const t100 = image.tracks[100][0]!;
    expect(t100.sectors.map(s => [s.r, s.n])).toEqual([[0, 0], [1, 1]]);
    expect(t100.sectors[0].data[0]).toBe(2900 & 0xFF);
    expect(t100.sectors[1].data.every(b => b === 0x77)).toBe(true);
    expect(image.tracks[3][0]!.sectors[4].data[0]).toBe((3 * 29 + 4) & 0xFF);
  });

  it('writes an image back byte for byte', () => {
    const noFree = JV3_ENTRIES.filter(e => e.h[0] !== 0xFF);
    const file = jv3(noFree, 0x00);
    const { image, writeProtected } = parseJv3(file)!;
    expect(Array.from(serializeJv3(image, writeProtected))).toEqual(Array.from(file));
  });

  it('writes a double-density F9 as F8 and FA as FB (one DD mark bit)', () => {
    const { image } = parseJv3(jv3([{ h: [0, 0, 0x83], data: fill(512, () => 1) }]))!;
    const sec = image.tracks[0][0]!.sectors[0];
    setSectorDam(sec, 0xF9);
    expect(serializeJv3(image)[2]).toBe(0x80 | 0x20 | 0x03);
    setSectorDam(sec, 0xFA);
    expect(serializeJv3(image)[2]).toBe(0x80 | 0x03);
  });
});

// ── DMK ─────────────────────────────────────────────────────────────────────

describe('DMK', () => {
  it('has a CRC helper that is CRC-16/CCITT-FALSE', () => {
    expect(crc16(ascii('123456789'))).toBe(0x29B1);
  });

  const TRACK_LEN = 0x0C00;

  /** One single-sided track holding an FM sector (stored doubled) and an MFM
   *  sector whose data CRC is wrong, plus an FM sector whose ID CRC is wrong. */
  function dmk(): { file: Uint8Array; fmData: number[]; mfmData: number[] } {
    const track = new Array<number>(TRACK_LEN).fill(0);
    const put = (at: number, bytes: number[]) => bytes.forEach((b, i) => { track[at + i] = b; });
    const putDoubled = (at: number, bytes: number[]) => put(at, bytes.flatMap(b => [b, b]));
    const ptr = (i: number, v: number) => put(i * 2, [v & 0xFF, v >> 8]);

    // FM sector: track 0, side 0, sector 1, 128 bytes, FA mark.
    const fmId = [0, 0, 1, 0];
    const fmIdCrc = crc16([0xFE, ...fmId]);
    const fmData = fill(128, i => i * 5);
    const fmDataCrc = crc16([0xFA, ...fmData]);
    putDoubled(0x100, [
      0xFE, ...fmId, fmIdCrc >> 8, fmIdCrc & 0xFF,
      ...new Array(11).fill(0xFF), ...new Array(6).fill(0x00),
      0xFA, ...fmData, fmDataCrc >> 8, fmDataCrc & 0xFF,
    ]);
    ptr(0, 0x100);

    // MFM sector: track 0, side 0, sector 2, 256 bytes, FB, data CRC off by one.
    const mfmId = [0, 0, 2, 1];
    const mfmIdCrc = crc16([0xA1, 0xA1, 0xA1, 0xFE, ...mfmId]);
    const mfmData = fill(256, i => 255 - i);
    const mfmDataCrc = crc16([0xA1, 0xA1, 0xA1, 0xFB, ...mfmData]) ^ 1;
    put(0x2FD, [
      0xA1, 0xA1, 0xA1, 0xFE, ...mfmId, mfmIdCrc >> 8, mfmIdCrc & 0xFF,
      ...new Array(22).fill(0x4E), ...new Array(12).fill(0x00),
      0xA1, 0xA1, 0xA1, 0xFB, ...mfmData, mfmDataCrc >> 8, mfmDataCrc & 0xFF,
    ]);
    ptr(1, 0x8000 | 0x300);

    // FM sector 3 with a bad ID CRC.
    const badId = [0, 0, 3, 0];
    const badIdCrc = crc16([0xFE, ...badId]) ^ 0x100;
    putDoubled(0x600, [0xFE, ...badId, badIdCrc >> 8, badIdCrc & 0xFF]);
    ptr(2, 0x600);

    const header = [0x00, 1, TRACK_LEN & 0xFF, TRACK_LEN >> 8, 0x10, ...new Array(11).fill(0)];
    return { file: Uint8Array.from([...header, ...track]), fmData, mfmData };
  }

  it('decodes FM (doubled) and MFM sectors from the IDAM table', () => {
    const { file, fmData, mfmData } = dmk();
    const { image, writeProtected } = parseDmk(file)!;
    expect(writeProtected).toBe(false);
    expect([image.numTracks, image.numSides]).toEqual([1, 1]);
    const t = image.tracks[0][0]!;
    expect(t.sectors.map(s => [s.r, s.n])).toEqual([[1, 0], [2, 1], [3, 0]]);
    const [fm, mfm, bad] = t.sectors;
    expect(sectorDam(fm)).toBe(0xFA);
    expect(Array.from(fm.data)).toEqual(fmData);
    expect(fm.st1 & 0x20).toBe(0);
    expect(fm.st2 & 0x20).toBe(0);
    expect(sectorDam(mfm)).toBe(0xFB);
    expect(Array.from(mfm.data)).toEqual(mfmData);
    expect(mfm.st2 & 0x20).toBe(0x20);
    // An ID CRC error: ST1 DE without ST2 DD.
    expect(bad.st1 & 0x20).toBe(0x20);
    expect(bad.st2 & 0x20).toBe(0);
    // FM and MFM on one track: neither density alone describes it.
    expect(t.encoding).toBeUndefined();
  });

  it('reads the write-protect byte (FF protected)', () => {
    const { file } = dmk();
    file[0] = 0xFF;
    expect(parseDmk(file)!.writeProtected).toBe(true);
  });
});

// ── Detection ───────────────────────────────────────────────────────────────

describe('TRS-80 disk detection', () => {
  it('tells DMK, JV1 and JV3 apart in xtrs\'s order', () => {
    const dmkHeader = [0x00, 1, 0x00, 0x0C, 0x10, ...new Array(11).fill(0)];
    expect(detectTrs80Disk(Uint8Array.from([...dmkHeader, ...new Array(0x0C00).fill(0)]))).toBe('dmk');
    expect(detectTrs80Disk(jv3(JV3_ENTRIES))).toBe('jv3');
    // A Model I boot sector starts 00 FE: JV1, even where 0x21FF reads like
    // a JV3 write-protect byte.
    const boot = new Uint8Array(35 * 2560).fill(0xE5);
    boot[0] = 0x00; boot[1] = 0xFE; boot[0x21FF] = 0x00;
    expect(detectTrs80Disk(boot)).toBe('jv1');
    // No boot sector and no JV3 byte: a whole number of sectors is JV1.
    const data = new Uint8Array(35 * 2560).fill(0xE5);
    expect(detectTrs80Disk(data)).toBe('jv1');
    expect(detectTrs80Disk(new Uint8Array(1000))).toBeNull();
  });

  it('parses and names the problem with a damaged image', () => {
    expect(parseTrs80Disk(new Uint8Array(1000))).toMatch(/not a JV1, JV3 or DMK/);
    expect(typeof parseTrs80Disk(jv3(JV3_ENTRIES))).toBe('object');
  });
});

// ── FD1771 and FD179x address marks ─────────────────────────────────────────

/** One single-density track 0 whose sectors 0-3 carry FB, FA, F9, F8. */
function markedImage(encoding: 'fm' | 'mfm' = 'fm'): DskImage {
  const sectors: DskSector[] = [0xFB, 0xFA, 0xF9, 0xF8].map((mark, r) => {
    const s: DskSector = { c: 0, h: 0, r, n: 0, st1: 0, st2: 0, data: new Uint8Array(128).fill(r + 1) };
    setSectorDam(s, mark);
    return s;
  });
  const track: DskTrack = { sectors, sectorMap: new Map(sectors.map((s, i) => [s.r, i])), gap3: 12, filler: 0xE5, encoding };
  return { format: 'extended', numTracks: 1, numSides: 1, tracks: [[track]], diskFormat: '', protection: '' };
}

function controller(variant: '1771' | '179x', image = markedImage()): WD179x {
  const fdc = new WD179x({ variant, statusBit7: 'not-ready', formatSectorsPerTrack: 10 });
  fdc.insertDisk(image, 0);
  fdc.selectDrive(0);
  if (variant === '179x') fdc.setDensity(true);
  fdc.writeCommand(0x03);   // RESTORE
  fdc.readStatus();
  return fdc;
}

/** Read sector `r` to the end; the status after the transfer. */
function readSector(fdc: WD179x, r: number, cmd = 0x88): { status: number; data: number[] } {
  fdc.writeSectorReg(r);
  fdc.writeCommand(cmd);
  const data: number[] = [];
  for (let i = 0; i < 128; i++) data.push(fdc.readData());
  return { status: fdc.readStatus(), data };
}

function writeSector(fdc: WD179x, r: number, cmd: number, byte: number): number {
  fdc.writeSectorReg(r);
  fdc.writeCommand(cmd);
  for (let i = 0; i < 128; i++) fdc.writeData(byte);
  return fdc.readStatus();
}

describe('FD1771 address marks', () => {
  it('reports the read mark in status bits 6-5: FB 00, FA 01, F9 10, F8 11', () => {
    const fdc = controller('1771');
    const bits = [0, 1, 2, 3].map(r => readSector(fdc, r).status & 0x60);
    expect(bits).toEqual([0x00, 0x20, 0x40, 0x60]);
    expect(readSector(fdc, 1).data.every(b => b === 2)).toBe(true);
  });

  it('writes the mark a1 a0 picks: A8 FB, A9 FA, AA F9, AB F8', () => {
    const img = markedImage();
    const fdc = controller('1771', img);
    const sec = img.tracks[0][0]!.sectors;
    expect(writeSector(fdc, 0, 0xAB, 0x31) & 0x01).toBe(0);
    expect(writeSector(fdc, 1, 0xA8, 0x32) & 0x01).toBe(0);
    writeSector(fdc, 2, 0xA9, 0x33);
    writeSector(fdc, 3, 0xAA, 0x34);
    expect(sec.map(sectorDam)).toEqual([0xF8, 0xFB, 0xFA, 0xF9]);
    expect(sec[2].data.every(b => b === 0x33)).toBe(true);
    // And reads them back with the matching status.
    expect(readSector(fdc, 0).status & 0x60).toBe(0x60);
    expect(readSector(fdc, 3).status & 0x60).toBe(0x40);
  });

  it('reads only single density, whatever density the host asks for', () => {
    const fdc = controller('1771', markedImage('mfm'));
    fdc.setDensity(false);
    expect(readSector(fdc, 0).status & 0x10).toBe(0x10);   // RECORD NOT FOUND
  });

  it('raises INTRQ when a polled command ends, and a status read drops it', () => {
    const fdc = controller('1771');
    expect(fdc.interruptRequest).toBe(false);
    fdc.writeSectorReg(0);
    fdc.writeCommand(0x88);
    expect(fdc.interruptRequest).toBe(false);
    for (let i = 0; i < 128; i++) fdc.readData();
    expect(fdc.interruptRequest).toBe(true);
    fdc.readStatus();
    expect(fdc.interruptRequest).toBe(false);
  });

  it('raises INTRQ for Force Interrupt D8 (immediate) but not D0', () => {
    const fdc = controller('1771');
    fdc.writeCommand(0xD0);
    expect(fdc.interruptRequest).toBe(false);
    fdc.writeCommand(0xD8);
    expect(fdc.interruptRequest).toBe(true);
  });
});

describe('FD179x address marks', () => {
  it('has one record-type bit: clear for FB and FA, set for F9 and F8', () => {
    const fdc = controller('179x');
    const bits = [0, 1, 2, 3].map(r => readSector(fdc, r, 0x80).status & 0x20);
    expect(bits).toEqual([0, 0, 0x20, 0x20]);
  });

  it('writes F8 for a0 = 1 and FB for a0 = 0', () => {
    const img = markedImage();
    const fdc = controller('179x', img);
    writeSector(fdc, 0, 0xA1, 0);
    writeSector(fdc, 3, 0xA0, 0);
    expect(sectorDam(img.tracks[0][0]!.sectors[0])).toBe(0xF8);
    expect(sectorDam(img.tracks[0][0]!.sectors[3])).toBe(0xFB);
  });
});

// ── Expansion Interface ─────────────────────────────────────────────────────

describe('Model I Expansion Interface', () => {
  it('is absent until plugged in: 37E0-37EF read FF and RAM stops at 7FFF', () => {
    const m = new Trs80Machine('trs80m1', null);
    expect(m.memory.readByte(0x37EC)).toBe(0xFF);
    expect(m.memory.readByte(0x37E0)).toBe(0xFF);
    m.memory.writeByte(0xC000, 0x12);
    expect(m.memory.readByte(0xC000)).toBe(0xFF);
    m.setExpansionFitted(true);
    m.memory.writeByte(0xC000, 0x12);
    m.memory.writeByte(0xFFFF, 0x34);
    expect(m.memory.readByte(0xC000)).toBe(0x12);
    expect(m.memory.readByte(0xFFFF)).toBe(0x34);
    expect(m.memory.readByte(0x37E8)).toBe(0x30);   // printer: ready, nothing attached
    expect(m.memory.readByte(0x37E4)).toBe(0xFF);
  });

  it('comes out of reset with the FD1771 restored: head loaded and track 0, not 00 or FF', () => {
    const ei = new Trs80Expansion(TRS80_M1_CPU_CLOCK);
    ei.fitted = true;
    ei.reset(0);
    const status = ei.read(0x37EC);
    expect(status & 0x24).toBe(0x24);
    expect(status).not.toBe(0x00);
    expect(status).not.toBe(0xFF);
  });

  it('ticks the clock 40 times a second', () => {
    const ei = new Trs80Expansion(TRS80_M1_CPU_CLOCK);
    ei.fitted = true;
    ei.reset(0);
    let ticks = 0;
    for (let t = 0; t <= TRS80_M1_CPU_CLOCK; t += 20) {
      ei.advanceTo(t);
      if (ei.peekLatch() & 0x80) { ticks++; ei.read(0x37E0); }
    }
    expect(ticks).toBe(40);
  });

  it('clears only the clock bit when the latch is read; INTRQ stays until the status is', () => {
    const ei = new Trs80Expansion(TRS80_M1_CPU_CLOCK);
    ei.fitted = true;
    ei.reset(0);
    ei.read(0x37EC);                  // acknowledge the reset's RESTORE
    ei.write(0x37EC, 0xD8);           // Force Interrupt, immediate
    ei.advanceTo(TRS80_M1_CPU_CLOCK); // a clock tick is due
    expect(ei.intLine).toBe(true);
    expect(ei.read(0x37E0)).toBe(0xC0);
    expect(ei.read(0x37E3)).toBe(0x40);
    expect(ei.intLine).toBe(true);
    ei.read(0x37EC);
    expect(ei.read(0x37E0)).toBe(0x00);
    expect(ei.intLine).toBe(false);
  });

  it('holds INT low when the interface is not plugged in', () => {
    const ei = new Trs80Expansion(TRS80_M1_CPU_CLOCK);
    ei.reset(0);
    ei.advanceTo(TRS80_M1_CPU_CLOCK);
    expect(ei.intLine).toBe(false);
  });

  it('selects drives 0-3 with bits 0-3 and starts the motors', () => {
    const ei = new Trs80Expansion(TRS80_M1_CPU_CLOCK);
    ei.fitted = true;
    ei.reset(0);
    ei.fdc.motorOn = false;
    ei.write(0x37E1, 0x04);
    expect(ei.fdc.currentDrive).toBe(2);
    expect(ei.fdc.motorOn).toBe(true);
    ei.write(0x37E0, 0x08);
    expect(ei.fdc.currentDrive).toBe(3);
  });
});

// ── Through the ROM ─────────────────────────────────────────────────────────

const screen = (m: Trs80Machine) => trs80ScreenText(m.memory.getVram(), m.wideMode);

function typeText(m: Trs80Machine, text: string, hold = 3): void {
  for (const ch of text) {
    expect(m.keyboard.charDown(ch), `no key types ${JSON.stringify(ch)}`).toBe(true);
    m.runUntil(hold);
    m.keyboard.charUp(ch);
    m.runUntil(hold);
  }
}

function bootRom(): Trs80Machine {
  const m = new Trs80Machine('trs80m1', null);
  m.loadROM(new Uint8Array(readFileSync(ROM_PATH)));
  return m;
}

describe.skipIf(!existsSync(ROM_PATH))('Level II with the Expansion Interface', () => {
  it('reaches BASIC with no disk (BREAK held at power-up) and sees 48K', () => {
    const m = bootRom();
    m.setExpansionFitted(true);
    m.reset();
    m.runUntil(60);
    expect(screen(m)).toContain('MEMORY SIZE');
    typeText(m, '\n');
    // Level II sizes memory a byte at a time: 48K takes over a second.
    m.runUntil(150);
    expect(screen(m)).toContain('READY');
    typeText(m, 'PRINT MEM\n');
    m.runUntil(10);
    const mem = Number(/^\s*(\d+)\s*$/m.exec(screen(m).split('READY').slice(-2)[0] ?? '')?.[1]);
    // 48K of RAM less Level II's own workspace and the program area's start.
    expect(mem).toBeGreaterThan(40000);
    expect(mem).toBeLessThan(49152);
  });
});

describe.skipIf(!existsSync(ROM_PATH) || !existsSync(LDOS) || !existsSync(LDOS_EXTRA))('LDOS 5.3.1 on the Model I', () => {
  const HOLD = 6;

  async function ldos(): Promise<Trs80Machine> {
    const m = bootRom();
    m.reset();
    const r0 = await m.services.media.mount(new Uint8Array(readFileSync(LDOS)), 'ld1-531.dsk');
    expect(r0.ok, r0.message).toBe(true);
    expect(r0.message).toContain('Expansion Interface plugged in');
    const r1 = await m.services.media.mount(new Uint8Array(readFileSync(LDOS_EXTRA)), 'ld1x-531.dsk', 'b');
    expect(r1.ok, r1.message).toBe(true);
    m.runUntil(150);
    expect(screen(m)).toContain('DATE ?');
    typeText(m, '01/20/92\n', HOLD);
    m.runUntil(120);
    typeText(m, '\n', HOLD);
    m.runUntil(120);
    expect(screen(m)).toMatch(/LDOS Ready/i);
    return m;
  }

  it('boots from drive :0, lists a directory and copies a file to drive :1', async () => {
    const m = await ldos();
    typeText(m, 'DIR :0\n', HOLD);
    m.runUntil(400);
    expect(screen(m)).toMatch(/DRIVE :0 LDOS531/);
    expect(screen(m)).toMatch(/^TED\/CMD /m);

    expect(Array.from(m.services.disks.save('b')!.data).join()).not.toContain(ascii('TEDX    CMD').join());
    typeText(m, 'COPY TED/CMD:0 TO TEDX/CMD:1\n', HOLD);
    m.runUntil(400);
    const saved = m.services.disks.save('b')!;
    expect(saved.name).toBe('ld1x-531.dsk');
    const reparsed = parseTrs80Disk(saved.data);
    expect(typeof reparsed).toBe('object');
    // The new file's directory entry: name and extension padded to 8 and 3.
    expect(Array.from(saved.data).join()).toContain(ascii('TEDX    CMD').join());
  }, 120_000);

  it('round-trips a .trs80state snapshot with its disks', async () => {
    const m = await ldos();
    const state = await m.services.snapshots.save('.trs80state');

    const fresh = bootRom();
    fresh.reset();
    fresh.runUntil(10);
    const r = await fresh.services.media.mount(state, 'saved.trs80state');
    expect(r.ok, r.message).toBe(true);
    expect(fresh.services.disks.drives.slice(0, 2).map(d => d.mediaName)).toEqual(['ld1-531.dsk', 'ld1x-531.dsk']);
    typeText(fresh, 'DIR :1\n', HOLD);
    fresh.runUntil(400);
    expect(screen(fresh)).toMatch(/DRIVE :1 LDOSXTRA/);
  }, 120_000);
});
