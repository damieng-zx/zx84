/**
 * ADFS floppy images. An ADFS disc is 16 × 256-byte sectors per track, IDs 0-15
 * with no interleave. An ADFS L (640K) image stores the cylinders in turn, side 0
 * then side 1 of each — the .adl convention of BeebEm, MAME and Greaseweazle —
 * while ADFS itself numbers logical sectors through side 0 before side 1. On a
 * real .adl (BeebEm's L3FS-ISW) a text file's sector 15 runs on in image sector
 * 32, the first sector of cylinder 1 side 0.
 */

import { describe, it, expect } from 'vitest';
import {
  ADFS_TRACK_BYTES, blankAdfs, isAdfsLength, parseAdfs, serializeAdfs,
} from '@/media/floppy/adfs.ts';

/** A disc whose every byte records its logical sector number (low byte) so layout errors show. */
function labelled(sectors: number): Uint8Array {
  const d = new Uint8Array(sectors * 256);
  for (let s = 0; s < sectors; s++) d.fill(s & 0xFF, s * 256, (s + 1) * 256);
  return d;
}

describe('ADFS image geometry', () => {
  it.each([
    [160 * 1024, 40, 1],
    [320 * 1024, 80, 1],
    [640 * 1024, 80, 2],
  ])('treats a %i byte image as %i tracks, %i sides', (bytes, tracks, sides) => {
    const img = parseAdfs(new Uint8Array(bytes));
    expect(img.numTracks).toBe(tracks);
    expect(img.numSides).toBe(sides);
    expect(img.diskFormat).toBe('ADFS');
  });

  it('pads a truncated image up to its size class', () => {
    const img = parseAdfs(new Uint8Array(200 * 1024));           // more than an S disc: an M disc cut short
    expect(img.numTracks).toBe(80);
    expect(img.numSides).toBe(1);
    expect(img.tracks[79][0]!.sectors).toHaveLength(16);
  });

  it('keeps a trimmed .adl double-sided when told it is', () => {
    const img = parseAdfs(new Uint8Array(200 * 1024), true);
    expect(img.numSides).toBe(2);
    expect(img.tracks[79][1]!.sectors).toHaveLength(16);
  });

  it('rejects empty and oversized images', () => {
    expect(() => parseAdfs(new Uint8Array(0))).toThrow();
    expect(() => parseAdfs(new Uint8Array(700 * 1024))).toThrow();
  });

  it('only recognises whole-track lengths up to 640K', () => {
    expect(isAdfsLength(655360)).toBe(true);
    expect(isAdfsLength(655360 + 256)).toBe(false);
    expect(isAdfsLength(4000)).toBe(false);
    expect(isAdfsLength(0)).toBe(false);
  });
});

describe('ADFS sector layout', () => {
  it('numbers sectors 0-15 in physical order, 256 bytes each (size code 1)', () => {
    const t = parseAdfs(labelled(16 * 40)).tracks[0][0]!;
    expect(t.sectors.map(s => s.r)).toEqual([...Array(16).keys()]);
    expect(t.sectors.every(s => s.n === 1 && s.data.length === 256)).toBe(true);
    expect(t.sectorMap.get(9)).toBe(9);
    expect(t.sectors[0].c).toBe(0);
    expect(t.sectors[0].h).toBe(0);
  });

  it('single-sided images run track after track', () => {
    const img = parseAdfs(labelled(16 * 40));
    expect(img.tracks[3][0]!.sectors[5].data[0]).toBe(3 * 16 + 5);
  });

  it('double-sided images interleave the sides cylinder by cylinder', () => {
    const img = parseAdfs(labelled(2560));
    // Image sector 16 is side 1 of cylinder 0; cylinder 1 side 0 starts at 32.
    expect(img.tracks[0][1]!.sectors[0].data[0]).toBe(16);
    expect(img.tracks[1][0]!.sectors[0].data[0]).toBe(32);
    expect(img.tracks[79][0]!.sectors[15].data[0]).toBe((79 * 32 + 15) & 0xFF);
    expect(img.tracks[79][1]!.sectors[15].data[0]).toBe(2559 & 0xFF);
    expect(img.tracks[0][1]!.sectors[0].h).toBe(1);
  });
});

describe('ADFS serialisation', () => {
  it('round-trips an L image byte for byte', () => {
    const src = labelled(2560);
    expect(Array.from(serializeAdfs(parseAdfs(src)))).toEqual(Array.from(src));
  });

  it('writes sector changes back at their place in the image', () => {
    const img = parseAdfs(labelled(2560));
    img.tracks[2][1]!.sectors[3].data.fill(0xAA);
    const out = serializeAdfs(img);
    expect(out[((2 * 2 + 1) * 16 + 3) * 256]).toBe(0xAA);
    expect(out[((2 * 2 + 1) * 16 + 4) * 256]).toBe(((2 * 2 + 1) * 16 + 4) & 0xFF);
  });

  it('builds blank discs of each class', () => {
    const l = blankAdfs(80, true);
    expect(serializeAdfs(l).length).toBe(640 * 1024);
    expect(serializeAdfs(blankAdfs(40, false)).length).toBe(40 * ADFS_TRACK_BYTES);
    const m = blankAdfs(80, false);
    expect([m.numTracks, m.numSides]).toEqual([80, 1]);
    expect(blankAdfs(80, true).numSides).toBe(2);
  });

  it('formats a blank disc: one free space after an empty root directory', () => {
    const d = serializeAdfs(blankAdfs(80, true));
    // 2560 sectors; the map has 2 and the root directory 5, so 2553 are free.
    expect([...d.subarray(0, 3)]).toEqual([7, 0, 0]);
    expect([...d.subarray(0xFC, 0x100)]).toEqual([0x00, 0x0A, 0x00, 0x11]);
    expect([...d.subarray(0x100, 0x103)]).toEqual([0xF9, 0x09, 0x00]);
    expect([...d.subarray(0x1FE, 0x200)]).toEqual([3, 0x05]);
    const text = (at: number, n: number): string => String.fromCharCode(...d.subarray(at, at + n));
    expect([text(0x201, 4), text(0x6FB, 4), text(0x6CC, 1)]).toEqual(['Hugo', 'Hugo', '$']);
    expect(d[0x205]).toBe(0);                                    // no entries
  });

  it('refuses a 40-track double-sided blank rather than building an 80-track one', () => {
    expect(() => blankAdfs(40, true)).toThrow();
  });
});
