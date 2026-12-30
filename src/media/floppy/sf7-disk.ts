/**
 * Sega SF-7000 disk images (`.sf7`).
 *
 * A headerless dump of one side of a 3" disk: 40 tracks of 16 MFM sectors of 256
 * bytes, numbered from 1, in order. That is 163,840 bytes. A system disk starts
 * with the letters "SYS:"; anything else is a data disk, or another program's.
 *
 * A disk whose layout a plain dump cannot hold is read from, and saved to, one of
 * the containers that can (see hfe.ts and dsk.ts).
 */

import type { DskImage, DskTrack } from './disk-image.ts';
import { hasRegularLayout, sniffDiskContainer } from './disk-detect.ts';
import { parseFloppyImage } from './hfe.ts';

const TRACKS = 40;
const SECTORS = 16;
const SECTOR_BYTES = 256;
export const SF7_SIZE = TRACKS * SECTORS * SECTOR_BYTES;
/** Gap 3 when formatting, and what an unused sector is filled with. */
const GAP3 = 42;
const FILLER = 0xE5;

/** Read a `.sf7`, or a disk in a container that names itself. Throws for anything else. */
export function parseSf7(data: Uint8Array): DskImage {
  if (sniffDiskContainer(data)) return parseFloppyImage(data);
  if (data.length !== SF7_SIZE) {
    throw new Error(`an SF-7000 disk is ${SF7_SIZE} bytes, and this file is ${data.length}`);
  }
  const tracks: DskTrack[][] = [];
  for (let c = 0; c < TRACKS; c++) {
    const track: DskTrack = { sectors: [], sectorMap: new Map(), gap3: GAP3, filler: FILLER, encoding: 'mfm' };
    for (let i = 0; i < SECTORS; i++) {
      const at = (c * SECTORS + i) * SECTOR_BYTES;
      track.sectorMap.set(i + 1, i);
      track.sectors.push({ c, h: 0, r: i + 1, n: 1, st1: 0, st2: 0, data: data.slice(at, at + SECTOR_BYTES) });
    }
    tracks.push([track]);
  }
  return { format: 'standard', numTracks: TRACKS, numSides: 1, tracks, diskFormat: 'SF-7000', protection: '' };
}

/** Whether a `.sf7` can hold all there is of `image`. */
export function isSf7Image(image: DskImage): boolean {
  return image.numSides === 1 && image.numTracks === TRACKS
    && image.tracks.every(sides => (sides[0]?.sectors.length ?? 0) > 0)
    && hasRegularLayout(image, { sectors: SECTORS, firstId: 1, size: SECTOR_BYTES, encoding: 'mfm' });
}

/** The dump of an image that {@link isSf7Image} accepts. */
export function serializeSf7(image: DskImage): Uint8Array {
  const out = new Uint8Array(SF7_SIZE);
  image.tracks.forEach((sides, c) => {
    for (const s of sides[0]!.sectors) out.set(s.data, (c * SECTORS + s.r - 1) * SECTOR_BYTES);
  });
  return out;
}

/** Track 20 holds Disk BASIC's directory in its first twelve sectors, and a copy
 *  of the allocation table in each of the last four. */
const DIRECTORY = 20 * SECTORS * SECTOR_BYTES;
const DIRECTORY_SECTORS = 12;
/** The table has a byte for each four sectors: these are free, and in use by the
 *  directory track itself. */
const BLOCK_FREE = 0xFF;
const BLOCK_SYSTEM = 0xFE;
const DIRECTORY_BLOCKS = [80, 81, 82, 83];

/** An empty disk, as Disk BASIC's UTILITY formats one. */
export function blankSf7(): Uint8Array {
  const disk = new Uint8Array(SF7_SIZE).fill(BLOCK_FREE);
  disk.fill(0, DIRECTORY, DIRECTORY + DIRECTORY_SECTORS * SECTOR_BYTES);
  for (let s = DIRECTORY_SECTORS; s < SECTORS; s++) {
    for (const block of DIRECTORY_BLOCKS) disk[DIRECTORY + s * SECTOR_BYTES + block] = BLOCK_SYSTEM;
  }
  return disk;
}
