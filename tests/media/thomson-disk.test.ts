/**
 * Thomson disk images. The layouts are written out here byte by byte, from the
 * published descriptions and the real files they were checked against, and not made
 * with the code under test.
 */
import { describe, expect, it } from 'vitest';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import {
  blankThomsonDisk, isSap, parseSap, parseThomsonFd, sapCrc, serializeSap, serializeThomsonFd,
} from '@/media/floppy/thomson-disk.ts';
import { sameBytes } from '../thomson-support.ts';

const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const sector = (image: DskImage, track: number, side: number, r: number) =>
  image.tracks[track][side]!.sectors.find((s) => s.r === r)!;
const order = (image: DskImage, track = 0) => image.tracks[track][0]!.sectors.map((s) => s.r);

/** A file in which each sector starts with its own place in the file, in sectors. */
function numbered(length: number, size: number): Uint8Array {
  const data = new Uint8Array(length);
  for (let i = 0; i * size < length; i++) data.set([i >> 8, i & 0xFF], i * size);
  return data;
}
const place = (image: DskImage, track: number, side: number, r: number) => {
  const { data } = sector(image, track, side, r);
  return data[0] << 8 | data[1];
};

describe('.fd', () => {
  it('of 81,920 bytes is 40 single-density tracks of 128-byte sectors', () => {
    const image = parseThomsonFd(numbered(81_920, 128))!;
    expect([image.numTracks, image.numSides, image.tracks[0][0]!.encoding]).toEqual([40, 1, 'fm']);
    expect(sector(image, 39, 0, 16)).toMatchObject({ c: 39, h: 0, n: 0, st1: 0, st2: 0 });
    expect([place(image, 0, 0, 1), place(image, 1, 0, 1), place(image, 39, 0, 16)]).toEqual([0, 16, 639]);
  });

  it('of 163,840 bytes is taken for 40 double-density tracks', () => {
    const image = parseThomsonFd(numbered(163_840, 256))!;
    expect([image.numTracks, image.numSides, image.tracks[0][0]!.encoding]).toEqual([40, 1, 'mfm']);
    expect(sector(image, 39, 0, 16)).toMatchObject({ c: 39, n: 1 });
    expect(place(image, 39, 0, 16)).toBe(639);
  });

  it('of 327,680 bytes is 80 tracks, unless there is a second disk half way through', () => {
    const data = numbered(327_680, 256);
    let image = parseThomsonFd(data)!;
    expect([image.numTracks, image.numSides]).toEqual([80, 1]);
    expect(place(image, 40, 0, 1)).toBe(640);
    // The block table is sector 2 of track 20: 00, then a byte for each half track,
    // where FE is one in use, as track 20's own two are.
    const table = 163_840 + (20 * 16 + 1) * 256;
    data[table] = 0; data[table + 41] = 0xFE;
    expect(parseThomsonFd(data)!.numSides).toBe(1);
    data[table + 42] = 0xFE;
    image = parseThomsonFd(data)!;
    expect([image.numTracks, image.numSides]).toEqual([40, 2]);
    expect([place(image, 0, 1, 1), place(image, 39, 0, 16)]).toEqual([640, 639]);
  });

  it('of 655,360 bytes has all of side 0 and then all of side 1', () => {
    const image = parseThomsonFd(numbered(655_360, 256))!;
    expect([image.numTracks, image.numSides]).toEqual([80, 2]);
    expect([place(image, 79, 0, 16), place(image, 0, 1, 1), place(image, 79, 1, 16)]).toEqual([1279, 1280, 2559]);
    // The controller's ROM formats both sides with a head number of 0.
    expect(sector(image, 5, 1, 1).h).toBe(0);
  });

  it.each([0, 81_536, 81_921, 335_426, 1_310_720])('is refused at %i bytes', (length) => {
    expect(parseThomsonFd(new Uint8Array(length))).toBeNull();
  });

  it('has the sectors pass the head in the order DSKINI lays down', () => {
    // "Exactly the 4th place on" for BASIC 1.0, going to the next free one; 7 for 1.1.
    expect(order(parseThomsonFd(new Uint8Array(81_920))!)).toEqual([1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15, 4, 8, 12, 16]);
    expect(order(parseThomsonFd(new Uint8Array(163_840))!)).toEqual([1, 8, 15, 6, 13, 4, 11, 2, 9, 16, 7, 14, 5, 12, 3, 10]);
  });

  it.each([[81_920, 128], [163_840, 256], [327_680, 256], [655_360, 256]])('of %i bytes is saved as it was', (length, size) => {
    const data = numbered(length, size);
    expect(sameBytes(serializeThomsonFd(parseThomsonFd(data)!), data)).toBe(true);
  });

  it('is not used for a disk it cannot hold', () => {
    const fresh = () => parseThomsonFd(new Uint8Array(163_840))!;
    const refused: ((image: DskImage) => void)[] = [
      (i) => { sector(i, 3, 0, 4).st2 = 0x40; },
      (i) => { i.tracks[3][0]!.sectors.pop(); },
      (i) => { i.tracks[3][0]!.encoding = 'fm'; },
      (i) => { i.tracks[3][0] = null; },
      (i) => { sector(i, 3, 0, 4).r = 5; },
      // 39 tracks is no size of disk.
      (i) => { i.tracks[39][0] = null; },
    ];
    for (const spoil of refused) {
      const image = fresh();
      spoil(image);
      expect(serializeThomsonFd(image)).toBeNull();
    }
  });

  it('is not used for two sides of 40 tracks that would be read back as 80', () => {
    const image = parseThomsonFd(blankThomsonDisk())!;
    expect(image.numSides).toBe(2);
    expect(sameBytes(serializeThomsonFd(image), blankThomsonDisk())).toBe(true);
    sector(image, 20, 1, 2).data[41] = 0xFF;
    expect(serializeThomsonFd(image)).toBeNull();
    expect(parseSap(serializeSap(image)!).numSides).toBe(2);
  });

  it('leaves out tracks that were never formatted at the end', () => {
    const image = parseThomsonFd(numbered(327_680, 256))!;
    for (let t = 40; t < 80; t++) image.tracks[t][0] = null;
    expect(sameBytes(serializeThomsonFd(image), numbered(327_680, 256).subarray(0, 163_840))).toBe(true);
  });
});

const SIGNATURE = "SYSTEME D'ARCHIVAGE PUKALL S.A.P. (c) Alexandre PUKALL Avril 1998";

/** The reflected CCITT CRC, a bit at a time. */
function crcOf(bytes: Iterable<number>): number {
  let crc = 0xFFFF;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >> 1) ^ 0x8408 : crc >> 1;
  }
  return crc;
}

/** `head0` gives the first byte of a sector's own header. */
function sap(type: number, tracks: number, size: number, head0: (t: number, r: number) => number = () => 0): Uint8Array {
  const out = [type, ...ascii(SIGNATURE)];
  for (let t = 0; t < tracks; t++) for (let r = 1; r <= 16; r++) {
    const plain = [head0(t, r), 0, t % 80, r, ...new Array<number>(size).fill(t ^ r)];
    const crc = crcOf(plain);
    out.push(...plain.slice(0, 4), ...plain.slice(4).map((b) => b ^ 0xB3), crc >> 8, crc & 0xFF);
  }
  return Uint8Array.from(out);
}

describe('.sap', () => {
  it('has the CRC-16 whose published check value for "123456789" is 6F91', () => {
    expect(sapCrc(ascii('1234'), ascii('56789'))).toBe(0x6F91);
    // By hand: FFFF with one 0 byte put through it.
    expect(sapCrc(Uint8Array.of(0), new Uint8Array())).toBe(0x0F87);
  });

  it.each([
    [1, 80, 1, 'mfm', 256], [2, 40, 1, 'fm', 128], [3, 40, 1, 'mfm', 256], [0x83, 40, 2, 'mfm', 256],
  ] as const)('of type %i has %i tracks on %i side(s)', (type, tracks, sides, density, size) => {
    const file = sap(type, tracks * sides, size);
    expect(file.length).toBe(66 + tracks * sides * 16 * (size + 6));
    const image = parseSap(file);
    expect([image.numTracks, image.numSides, image.tracks[0][0]!.encoding]).toEqual([tracks, sides, density]);
    expect(sector(image, 7, 0, 5)).toMatchObject({ c: 7, r: 5, n: size === 256 ? 1 : 0, st1: 0, st2: 0 });
    expect(sector(image, 7, 0, 5).data).toEqual(new Uint8Array(size).fill(7 ^ 5));
    if (sides === 2) expect(sector(image, 1, 1, 2).data[0]).toBe(41 ^ 2);
    expect(sameBytes(serializeSap(image), file)).toBe(true);
  });

  it('keeps its odd sectors, as deleted data', () => {
    const file = sap(1, 80, 256, (t, r) => t === 5 && r === 1 ? 4 : 0);
    const image = parseSap(file);
    expect([sector(image, 5, 0, 1).st2, sector(image, 5, 0, 2).st2]).toEqual([0x40, 0]);
    expect(sameBytes(serializeSap(image), file)).toBe(true);
  });

  it('reads a sector whose CRC is wrong as a CRC error, and saves it so', () => {
    const file = sap(1, 80, 256);
    file[66 + 262 * 3 + 100] ^= 1;
    const image = parseSap(file);
    expect([sector(image, 0, 0, 4).st1, sector(image, 0, 0, 4).st2]).toEqual([0x20, 0x20]);
    expect(sector(image, 0, 0, 3).st1).toBe(0);
    expect(sector(parseSap(serializeSap(image)!), 0, 0, 4).st1).toBe(0x20);
  });

  it('may have longer sectors, fewer to the track', () => {
    // Four of 1,024 bytes, code 2; and eight of 512, code 3.
    for (const [code, units] of [[2, 4], [3, 2]]) {
      const plain = sap(1, 80, 256);
      const track: number[] = [];
      for (let r = 1; r <= 16 / units; r++) {
        const s = [code, 0, 0, r, ...new Array<number>(256 * units).fill(r)];
        const crc = crcOf(s);
        track.push(...s.slice(0, 4), ...s.slice(4).map((b) => b ^ 0xB3), crc >> 8, crc & 0xFF);
      }
      const file = Uint8Array.from([...plain.subarray(0, 66), ...track, ...plain.subarray(66 + 16 * 262)]);
      const image = parseSap(file);
      expect(image.tracks[0][0]!.sectors.length).toBe(16 / units);
      expect(sector(image, 0, 0, 2)).toMatchObject({ n: units === 4 ? 3 : 2, st1: 0 });
      expect(sector(image, 1, 0, 1).data.length).toBe(256);
      expect(sameBytes(serializeSap(image), file)).toBe(true);
    }
  });

  it('is refused when it is cut short, of an unknown type or not a .sap at all', () => {
    const file = sap(1, 80, 256);
    expect(() => parseSap(file.subarray(0, file.length - 1))).toThrow('cut short');
    expect(() => parseSap(file.subarray(0, 66))).toThrow('cut short');
    const odd = file.slice(); odd[0] = 0;
    expect(() => parseSap(odd)).toThrow('unknown disk type');
    const other = file.slice(); other[10] ^= 1;
    expect(isSap(other)).toBe(false);
    expect(() => parseSap(other)).toThrow('not a .sap');
    expect(isSap(new Uint8Array(3))).toBe(false);
  });
});

it('a new disk has an empty directory on each side', () => {
  const disk = blankThomsonDisk();
  expect(disk.length).toBe(327_680);
  for (const side of [0, 163_840]) {
    const table = side + (20 * 16 + 1) * 256;
    expect([...disk.subarray(table - 1, table + 44)]).toEqual([0xFF, 0, ...new Array(40).fill(0xFF), 0xFE, 0xFE, 0xFF]);
    expect([disk[side + 20 * 4096 - 1], disk[side + 20 * 4096], disk[side + 21 * 4096 - 1], disk[side + 21 * 4096]])
      .toEqual([0xE5, 0xFF, 0xFF, 0xE5]);
  }
});
