/**
 * Acorn ADFS floppy images: `.adf`, `.ads`, `.adm` and `.adl`.
 *
 * Raw sector dumps — no header — of 16 × 256-byte sectors per track (IDs 0-15,
 * no interleave), as the Plus 3's WD1770 and ADFS lay them down:
 *
 *   ADFS S   160K   40 tracks, one side
 *   ADFS M   320K   80 tracks, one side
 *   ADFS L   640K   80 tracks, two sides, one 2560-sector volume
 *
 * An L image stores the tracks cylinder by cylinder, side 0 then side 1 of each
 * (as BeebEm, MAME and Greaseweazle read and write .adl files). That is not
 * ADFS's own logical order: ADFS fills side 0 track by track (logical sectors
 * 0-1279) before side 1, so logical sector 16 — the start of track 1, side 0 —
 * is the image's 33rd sector. Text files on real .adl images run on across that
 * gap (e.g. from image sector 15 to 32), which is how the layout was confirmed.
 *
 * They materialise into the shared `DskImage` model. Short files (images are
 * often trimmed after the last used sector) are padded with filler up to the
 * size class they belong to.
 */

import type { DskImage, DskSector, DskTrack } from './disk-image.ts';

export const ADFS_SECTOR_SIZE = 256;
export const ADFS_SECTORS_PER_TRACK = 16;
export const ADFS_TRACK_BYTES = ADFS_SECTOR_SIZE * ADFS_SECTORS_PER_TRACK;
const FILLER = 0xE5;

/** Image size by format class. */
const S_BYTES = 40 * ADFS_TRACK_BYTES;
const M_BYTES = 80 * ADFS_TRACK_BYTES;
const L_BYTES = 160 * ADFS_TRACK_BYTES;

export function isAdfsLength(length: number): boolean {
  return length > 0 && length % ADFS_TRACK_BYTES === 0 && length <= L_BYTES;
}

interface AdfsGeometry { tracks: 40 | 80; sides: 1 | 2 }

function geometryFor(length: number, doubleSided: boolean): AdfsGeometry {
  // A double-sided file may have been trimmed after the last used sector, which
  // a size alone can't tell from a smaller single-sided disc: `.adl` says so.
  if (doubleSided) return { tracks: 80, sides: 2 };
  if (length <= S_BYTES) return { tracks: 40, sides: 1 };
  if (length <= M_BYTES) return { tracks: 80, sides: 1 };
  return { tracks: 80, sides: 2 };
}

function buildTrack(data: Uint8Array, base: number, cyl: number, side: number): DskTrack {
  const sectors: DskSector[] = [];
  const sectorMap = new Map<number, number>();
  for (let r = 0; r < ADFS_SECTORS_PER_TRACK; r++) {
    const off = base + r * ADFS_SECTOR_SIZE;
    sectorMap.set(r, sectors.length);
    sectors.push({
      c: cyl, h: side, r, n: 1, st1: 0, st2: 0,
      data: data.slice(off, off + ADFS_SECTOR_SIZE),
    });
  }
  // ADFS discs are double density (MFM).
  return { sectors, sectorMap, gap3: 0x1B, filler: FILLER, encoding: 'mfm' };
}

/** Offset of a track in the file: a double-sided image interleaves the sides
 *  track by track, as DFS `.dsd` images do. */
function trackOffset(track: number, side: number, sides: number): number {
  return (track * sides + side) * ADFS_TRACK_BYTES;
}

export function parseAdfs(data: Uint8Array, doubleSided = false): DskImage {
  if (data.length === 0) throw new Error('ADFS image is empty');
  if (data.length > L_BYTES) throw new Error('ADFS image is larger than a 640K disc');
  const { tracks: numTracks, sides: numSides } = geometryFor(data.length, doubleSided);
  const total = numTracks * numSides * ADFS_TRACK_BYTES;
  if (data.length < total) {
    const full = new Uint8Array(total).fill(FILLER);
    full.set(data);
    data = full;
  }
  const tracks: (DskTrack | null)[][] = [];
  for (let t = 0; t < numTracks; t++) {
    const sides: (DskTrack | null)[] = new Array(numSides).fill(null);
    for (let s = 0; s < numSides; s++) {
      sides[s] = buildTrack(data, trackOffset(t, s, numSides), t, s);
    }
    tracks.push(sides);
  }
  return {
    format: 'standard',
    numTracks,
    numSides,
    tracks,
    diskFormat: 'ADFS',
    protection: '',
  };
}

/** Sectors taken by the free space map (2) and the root directory (5). */
const MAP_SECTORS = 2;
const ROOT_SECTORS = 5;

function put24(data: Uint8Array, at: number, value: number): void {
  data[at] = value & 0xFF; data[at + 1] = (value >> 8) & 0xFF; data[at + 2] = value >> 16;
}

/** Each sector of the map ends in a checksum of the rest: a sum from the last
 *  byte down to the first, starting from 255, with the carries added back in. */
function sealMapSector(sector: Uint8Array): void {
  let sum = 0xFF;
  for (let i = ADFS_SECTOR_SIZE - 2; i >= 0; i--) {
    if (sum > 0xFF) sum = (sum & 0xFF) + 1;
    sum += sector[i];
  }
  sector[ADFS_SECTOR_SIZE - 1] = sum & 0xFF;
}

/** A blank ADFS disc, formatted: one free space after an empty root directory.
 *  The ADFS has no formatter of its own (it was a program on the Welcome disc),
 *  and answers "Broken directory" to a disc without these. The layout is that of
 *  real discs: Acorn's own Master Welcome disc among them. */
export function blankAdfs(tracks: 40 | 80, doubleSided: boolean): DskImage {
  // ADFS has no 40-track double-sided format (S is one side, L is 80 x 2).
  if (tracks === 40 && doubleSided) throw new Error('ADFS has no 40-track double-sided format');
  const sides = doubleSided ? 2 : 1;
  const data = new Uint8Array(tracks * sides * ADFS_TRACK_BYTES).fill(FILLER);
  const used = MAP_SECTORS + ROOT_SECTORS;
  const total = tracks * sides * ADFS_SECTORS_PER_TRACK;
  data.fill(0, 0, used * ADFS_SECTOR_SIZE);

  const starts = data.subarray(0, ADFS_SECTOR_SIZE);
  const lengths = data.subarray(ADFS_SECTOR_SIZE, 2 * ADFS_SECTOR_SIZE);
  put24(starts, 0, used);
  put24(starts, 0xFC, total);
  put24(lengths, 0, total - used);
  lengths[0xFE] = 3;                       // the end of the list: one entry
  sealMapSector(starts);
  sealMapSector(lengths);

  const root = data.subarray(MAP_SECTORS * ADFS_SECTOR_SIZE, used * ADFS_SECTOR_SIZE);
  const text = (at: number, s: string): void => { for (let i = 0; i < s.length; i++) root[at + i] = s.charCodeAt(i); };
  text(0x001, 'Hugo');
  text(0x4CC, '$');                        // its name, its parent (itself) and its title
  put24(root, 0x4D6, MAP_SECTORS);
  text(0x4D9, '$\r');
  text(0x4FB, 'Hugo');
  return parseAdfs(data, doubleSided);
}

export function serializeAdfs(image: DskImage): Uint8Array {
  const numSides = image.numSides === 2 ? 2 : 1;
  const out = new Uint8Array(image.numTracks * numSides * ADFS_TRACK_BYTES).fill(FILLER);
  for (let t = 0; t < image.numTracks; t++) {
    for (let s = 0; s < numSides; s++) {
      const track = image.tracks[t]?.[s];
      if (!track) continue;
      const base = trackOffset(t, s, numSides);
      for (const sec of track.sectors) {
        if (sec.r < 0 || sec.r >= ADFS_SECTORS_PER_TRACK) continue;
        out.set(sec.data.subarray(0, ADFS_SECTOR_SIZE), base + sec.r * ADFS_SECTOR_SIZE);
      }
    }
  }
  return out;
}
