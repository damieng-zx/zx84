/** TI-99/4A disk images: how the sectors of a dump lie on the disk. */

import { describe, expect, it } from 'vitest';
import { blankTiDisk, isTiSingleDensity, parseTiDisk, serializeTiDisk } from '@/media/floppy/ti-disk.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';

const SECTOR = 256;
/** Every sector holds its own number, high byte first. */
function numbered(sectors: number): Uint8Array {
  const out = new Uint8Array(sectors * SECTOR);
  for (let s = 0; s < sectors; s++) { out[s * SECTOR] = s >> 8; out[s * SECTOR + 1] = s; }
  return out;
}
function parsed(data: Uint8Array): DskImage {
  const disk = parseTiDisk(data);
  if (typeof disk === 'string') throw new Error(disk);
  return disk;
}
function numberAt(disk: DskImage, c: number, h: number, r: number): number {
  const t = disk.tracks[c][h]!;
  const { data } = t.sectors[t.sectorMap.get(r)!];
  return (data[0] << 8) | data[1];
}
/** The volume block's own account of the disk. */
function describeAs(data: Uint8Array, perTrack: number, tracks: number, sides: number): Uint8Array {
  data.set([perTrack, 0x44, 0x53, 0x4B], 0x0C);
  data.set([tracks, sides], 0x11);
  return data;
}

describe('a sector dump', () => {
  it('runs out along the first side and back in along the second', () => {
    const disk = parsed(numbered(720));
    expect([disk.tracks.length, disk.numSides]).toEqual([40, 2]);
    expect(numberAt(disk, 0, 0, 0)).toBe(0);
    expect(numberAt(disk, 39, 0, 8)).toBe(359);
    expect(numberAt(disk, 39, 1, 0)).toBe(360);
    expect(numberAt(disk, 0, 1, 8)).toBe(719);
  });

  it('is single density at nine sectors a track', () => {
    expect(isTiSingleDensity(parsed(numbered(360)))).toBe(true);
    expect(isTiSingleDensity(parsed(numbered(1440)))).toBe(false);
  });

  it('is laid out as its volume block says when two layouts have its size', () => {
    // 720 sectors: 40 tracks on each of two sides, or 80 on one.
    const disk = parsed(describeAs(numbered(720), 9, 80, 1));
    expect([disk.tracks.length, disk.numSides]).toEqual([80, 1]);
  });

  it('goes by its size when the volume block is blank or cannot be right', () => {
    for (const [tracks, sides] of [[0, 0], [40, 2]]) {
      const disk = parsed(describeAs(numbered(360), 9, tracks, sides));
      expect([disk.tracks.length, disk.numSides]).toEqual([40, 1]);
    }
  });

  it('may have a map of bad sectors after it, which is left out', () => {
    const data = new Uint8Array(360 * SECTOR + 768).fill(0xFF);
    data.set(numbered(360));
    expect(serializeTiDisk(parsed(data))).toEqual(numbered(360));
  });

  it('is written back as it was read', () => {
    for (const sectors of [360, 720, 1440]) expect(serializeTiDisk(parsed(numbered(sectors)))).toEqual(numbered(sectors));
  });

  it('of no known size is refused', () => {
    expect(parseTiDisk(new Uint8Array(1000))).toMatch(/1000 bytes/);
    expect(parseTiDisk(new Uint8Array(0))).toBeTypeOf('string');
  });
});

describe('a track dump', () => {
  /** 3253 bytes a track, with 00 before each ID field and F7 F7 for each CRC. */
  function dump(sides: number, mark = 0xFB): Uint8Array {
    const out = new Uint8Array(3253 * 40 * sides).fill(0xFF);
    for (let h = 0; h < sides; h++) for (let c = 0; c < 40; c++) {
      let at = (h * 40 + c) * 3253 + 22;
      for (let r = 0; r < 9; r++) {
        out.set([0xFE, c, h, r, 1, 0xF7, 0xF7], at);
        out[at + 24] = mark;
        // Data that looks like an ID field must not be taken for one.
        out.fill(0xFE, at + 25, at + 25 + SECTOR);
        out.set([c, h * 16 + r], at + 25);
        at += 334;
      }
    }
    return out;
  }

  it('keeps the second side after all of the first', () => {
    const disk = parsed(dump(2));
    expect([disk.tracks.length, disk.numSides, disk.tracks[7][1]!.sectors.length]).toEqual([40, 2, 9]);
    expect(numberAt(disk, 7, 1, 8)).toBe(0x0718);
  });

  it('becomes a sector dump when it is saved', () => {
    const out = serializeTiDisk(parsed(dump(1)))!;
    expect(out.length).toBe(360 * SECTOR);
    expect([...out.subarray(13 * SECTOR, 13 * SECTOR + 3)]).toEqual([1, 4, 0xFE]);
  });
});

describe('a blank disk', () => {
  it('is named, formatted and empty', () => {
    const d = blankTiDisk(2, 'games');
    expect(new TextDecoder().decode(d.subarray(0, 10))).toBe('GAMES     ');
    // 720 sectors, 9 a track, "DSK", not protected, 40 tracks, 2 sides, single density.
    expect([...d.subarray(0x0A, 0x14)]).toEqual([0x02, 0xD0, 9, 0x44, 0x53, 0x4B, 0x20, 40, 2, 1]);
    // Sectors 0 and 1 are in use, then none to 719, and none exist past that.
    expect([d[0x38], d[0x39], d[0x38 + 89], d[0x38 + 90], d[0xFF]]).toEqual([3, 0, 0, 0xFF, 0xFF]);
    // No files in the directory.
    expect(d.subarray(SECTOR, 2 * SECTOR).every(b => b === 0)).toBe(true);
  });
});
