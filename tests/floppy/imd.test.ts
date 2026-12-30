/**
 * ImageDisk (.imd) codec, against section 6 of Dave Dunfield's ImageDisk
 * documentation: the ASCII header ending in 0x1A, the five-byte track header,
 * the numbering map then the optional cylinder and head maps, and the nine data
 * record types. Every image here is laid out by hand from that description.
 */

import { describe, it, expect } from 'vitest';
import { isImd, parseImd, serializeImd } from '@/media/floppy/imd.ts';
import { parseFloppyImage } from '@/media/floppy/hfe.ts';
import { sectorDam } from '@/media/floppy/disk-image.ts';

const ascii = (s: string) => Array.from(s, c => c.charCodeAt(0));
const HEADER = [...ascii('IMD 1.18: 30/12/2026 12:00:00\r\nA test disk\r\n'), 0x1A];
const imd = (...tracks: number[][]) => Uint8Array.from([...HEADER, ...tracks.flat()]);
/** 128 bytes counting up from `from`. */
const ramp = (from: number) => Array.from({ length: 128 }, (_, i) => (from + i) & 0xFF);
/** Everything after the header's 0x1A. */
const body = (file: Uint8Array) => Array.from(file.subarray(file.indexOf(0x1A) + 1));

describe('IMD sector records', () => {
  // Mode 2 (250 kbit/s FM), cylinder 0, head 0, nine 128-byte sectors.
  const track = [
    2, 0, 0, 9, 0,
    1, 2, 3, 4, 5, 6, 7, 8, 9,
    0,
    1, ...ramp(1),
    2, 0xAA,
    3, ...ramp(3),
    4, 0xBB,
    5, ...ramp(5),
    6, 0xCC,
    7, ...ramp(7),
    8, 0xDD,
  ];
  const sectors = parseImd(imd(track)).tracks[0][0]!.sectors;

  it.each([
    // index, first bytes, address mark, data error
    [1, [1, 2, 3], 0xFB, false],
    [2, [0xAA, 0xAA, 0xAA], 0xFB, false],
    [3, [3, 4, 5], 0xF8, false],
    [4, [0xBB, 0xBB, 0xBB], 0xF8, false],
    [5, [5, 6, 7], 0xFB, true],
    [6, [0xCC, 0xCC, 0xCC], 0xFB, true],
    [7, [7, 8, 9], 0xF8, true],
    [8, [0xDD, 0xDD, 0xDD], 0xF8, true],
  ] as const)('decodes record type %i', (type, first, mark, bad) => {
    const s = sectors[type];
    expect(s.data).toHaveLength(128);
    expect(Array.from(s.data.subarray(0, 3))).toEqual(first);
    expect(sectorDam(s)).toBe(mark);
    // A data CRC error is DE in ST1 with DD in ST2.
    expect([(s.st1 & 0x20) !== 0, (s.st2 & 0x20) !== 0]).toEqual([bad, bad]);
  });

  it('gives a sector that could not be read no data address mark', () => {
    // Type 0 has no payload: the sector after it must still line up.
    expect([sectors[0].st1 & 0x01, sectors[0].st2 & 0x01]).toEqual([1, 1]);
    expect(sectors[1].data[127]).toBe(128);
  });

  it('writes the same records back', () => {
    expect(body(serializeImd(parseImd(imd(track))))).toEqual(track);
  });
});

describe('IMD track headers', () => {
  /** One 128-byte sector, filled with E5. */
  const one = (mode: number, cyl = 0, head = 0) => [mode, cyl, head, 1, 0, 1, 2, 0xE5];

  it.each([[0, 'fm'], [1, 'fm'], [2, 'fm'], [3, 'mfm'], [4, 'mfm'], [5, 'mfm']] as const)(
    'mode %i is %s', (mode, want) => {
      expect(parseImd(imd(one(mode))).tracks[0][0]!.encoding).toBe(want);
    });

  it('keeps the order the sectors pass the head', () => {
    const t = parseImd(imd([5, 0, 0, 3, 0, 3, 1, 2, 2, 0x33, 2, 0x11, 2, 0x22])).tracks[0][0]!;
    expect(t.sectors.map(s => s.r)).toEqual([3, 1, 2]);
    expect(t.sectors[t.sectorMap.get(2)!].data[0]).toBe(0x22);
  });

  it('takes the cylinder map, then the head map, when the head byte flags them', () => {
    const track = [5, 2, 0xC1, 2, 0, 1, 2, 40, 41, 0, 1, 2, 0x11, 2, 0x22];
    const image = parseImd(imd(track));
    expect(image.numTracks).toBe(3);
    expect(image.numSides).toBe(2);
    expect(image.tracks[2][0]).toBeNull();
    expect(image.tracks[2][1]!.sectors.map(s => [s.c, s.h, s.r])).toEqual([[40, 0, 1], [41, 1, 2]]);
    expect(body(serializeImd(image))).toEqual(track);
  });

  it('reads the per-sector size table of the 0xFF extension', () => {
    // Sizes 128 and 256, little-endian, after the maps.
    const track = [5, 0, 0, 2, 0xFF, 1, 2, 0x80, 0x00, 0x00, 0x01, 2, 0x11, 2, 0x22];
    const image = parseImd(imd(track));
    expect(image.tracks[0][0]!.sectors.map(s => [s.n, s.data.length])).toEqual([[0, 128], [1, 256]]);
    expect(body(serializeImd(image))).toEqual(track);
  });

  it('writes a track too big for 250 kbit/s as a 500 kbit/s one', () => {
    // An 8" single-density track: 26 × 128 = 3328 bytes; 250 kbit/s FM holds 3125.
    const ids = Array.from({ length: 26 }, (_, i) => i + 1);
    const track = [0, 0, 0, 26, 0, ...ids, ...ids.flatMap(() => [2, 0xE5])];
    expect(body(serializeImd(parseImd(imd(track))))).toEqual(track);
  });
});

describe('IMD files', () => {
  it('is recognised by its signature, also by the shared floppy loader', () => {
    const file = imd([5, 0, 0, 1, 0, 1, 2, 0x5A]);
    expect(isImd(file)).toBe(true);
    expect(isImd(Uint8Array.from(ascii('IMAGE')))).toBe(false);
    expect(parseFloppyImage(file).tracks[0][0]!.sectors[0].data[0]).toBe(0x5A);
  });

  it.each([
    ['no end to the comment', Uint8Array.from(ascii('IMD 1.18: a comment')), /comment/],
    ['a track header cut short', imd([5, 0, 0]), /truncated track header/],
    ['sector data cut short', imd([5, 0, 0, 1, 0, 1, 1, 0x00]), /truncated sector data/],
    ['no tracks', imd(), /no tracks/],
    ['a bad mode', imd([6, 0, 0, 1, 0, 1, 2, 0]), /recording mode 6/],
    ['a bad size', imd([5, 0, 0, 1, 7, 1, 2, 0]), /sector size 7/],
    ['a bad record', imd([5, 0, 0, 1, 0, 1, 9, 0]), /data record 9/],
  ])('refuses a file with %s', (_, file, message) => {
    expect(() => parseImd(file)).toThrow(message);
  });
});
