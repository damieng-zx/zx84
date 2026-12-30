/**
 * TI-99/4A disk images. Every sector is 256 bytes, numbered from 0.
 *
 * Sector dump (V9T9's, `.dsk`): the disk's sectors in the order the TI numbers
 * them, which runs out from track 0 to the last track on the first side and then
 * back in to track 0 on the second. 9 sectors a track are single density (FM); 16
 * and 18 are the double density of other makers' controllers. Some are followed
 * by a 768-byte map of bad sectors.
 *
 * Track dump (PC99's): the bytes of each track, ID fields and all, side 1's
 * tracks from 0 up and then side 2's from 0 up.
 *
 * A dump's size does not always settle its layout, so its first sector, the
 * volume information block, is asked first:
 *   00-09 name   0A-0B sectors   0C sectors a track   0D-0F "DSK"
 *   10 'P' when copy-protected   11 tracks a side   12 sides   13 density
 *   38-FF map of the sectors in use, lowest bit first
 *
 * Sector 1 is the directory: the sector of each file's own description, in the
 * order of their names, a word each and 0 after the last. The description opens
 * with the name, padded to 10 characters with spaces.
 */

import type { DskImage, DskSector, DskTrack } from './disk-image.ts';
import { setSectorDam } from './disk-image.ts';

export const TI_SECTOR_SIZE = 256;
export const TI_TRACKS = 40;
/** Sectors on a single-density track. */
export const TI_SECTORS = 9;
const SIZE_CODE = 1;
const BAD_SECTOR_MAP = 768;
const FILLER = 0xE5;

interface Geometry { readonly tracks: number; readonly sides: number; readonly sectors: number }

/** The order TI's formatter lays the sectors round a track. */
const INTERLEAVE: Readonly<Record<number, readonly number[]>> = {
  9: [0, 7, 5, 3, 1, 8, 6, 4, 2],
  16: [0, 9, 2, 11, 4, 13, 6, 15, 8, 1, 10, 3, 12, 5, 14, 7],
  18: [0, 11, 4, 15, 8, 1, 12, 5, 16, 9, 2, 13, 6, 17, 10, 3, 14, 7],
};

/** Bytes a track takes in a track dump. */
const FM_TRACK = 3253;
const MFM_TRACKS = [6872, 6144] as const;

const isVolume = (sector: Uint8Array): boolean =>
  sector[0x0D] === 0x44 && sector[0x0E] === 0x53 && sector[0x0F] === 0x4B; // "DSK"

/** Geometries tried in turn on a dump whose first sector does not say. */
const BY_SIZE: readonly Geometry[] = [
  { tracks: 40, sides: 1, sectors: 9 }, { tracks: 40, sides: 2, sectors: 9 },
  { tracks: 35, sides: 1, sectors: 9 }, { tracks: 35, sides: 2, sectors: 9 },
  { tracks: 40, sides: 2, sectors: 18 }, { tracks: 40, sides: 1, sectors: 16 }, { tracks: 40, sides: 2, sectors: 16 },
];

function geometryOf(data: Uint8Array): Geometry | null {
  const fits = (g: Geometry): boolean => {
    const size = g.tracks * g.sides * g.sectors * TI_SECTOR_SIZE;
    return data.length === size || data.length === size + BAD_SECTOR_MAP;
  };
  if (isVolume(data)) {
    const said = { tracks: data[0x11], sides: data[0x12], sectors: data[0x0C] };
    if (said.sides >= 1 && said.sides <= 2 && INTERLEAVE[said.sectors] && fits(said)) return said;
  }
  return BY_SIZE.find(fits) ?? null;
}

function track(sectors: DskSector[], encoding: 'fm' | 'mfm'): DskTrack {
  const sectorMap = new Map<number, number>();
  sectors.forEach((s, i) => { if (!sectorMap.has(s.r)) sectorMap.set(s.r, i); });
  return { sectors, sectorMap, gap3: 45, filler: FILLER, encoding };
}

function image(tracks: (DskTrack | null)[][], numSides: number, diskFormat: string): DskImage {
  return { format: 'standard', numTracks: tracks.length, numSides, tracks, diskFormat, protection: '' };
}

/** The first sector of a track in the TI's numbering. */
const firstSector = (g: Geometry, c: number, h: number): number =>
  (h === 0 ? c : 2 * g.tracks - 1 - c) * g.sectors;

function parseSectors(data: Uint8Array, g: Geometry): DskImage {
  const tracks = Array.from({ length: g.tracks }, (_, c) => Array.from({ length: g.sides }, (_side, h) => {
    const first = firstSector(g, c, h);
    return track(INTERLEAVE[g.sectors].map((r): DskSector => {
      const at = (first + r) * TI_SECTOR_SIZE;
      return { c, h, r, n: SIZE_CODE, st1: 0, st2: 0, data: data.slice(at, at + TI_SECTOR_SIZE) };
    }), g.sectors === TI_SECTORS ? 'fm' : 'mfm');
  }));
  return image(tracks, g.sides, 'TI-99/4A');
}

/** The furthest a data mark lies past its ID field: gap 2 and the sync. */
const DATA_MARK_WINDOW = 48;

/** The sectors in a track's bytes. Nothing checks the CRCs: PC99 writes F7 F7, the
 *  bytes that ask a controller for them, in their place. */
function scanTrack(raw: Uint8Array): DskSector[] {
  const out: DskSector[] = [];
  for (let at = 0; at + 7 <= raw.length; at++) {
    if (raw[at] !== 0xFE) continue;
    const [c, h, r, n] = raw.subarray(at + 1, at + 5);
    if (n > 3 || h > 1) continue;
    const size = 128 << n;
    let mark = at + 7;
    const last = Math.min(mark + DATA_MARK_WINDOW, raw.length - size - 1);
    while (mark <= last && (raw[mark] < 0xF8 || raw[mark] > 0xFB)) mark++;
    if (mark > last) continue;
    const sector: DskSector = { c, h, r, n, st1: 0, st2: 0, data: raw.slice(mark + 1, mark + 1 + size) };
    setSectorDam(sector, raw[mark]);
    out.push(sector);
    at = mark + size;
  }
  return out;
}

function trackDumpSides(data: Uint8Array): { size: number; sides: number } | null {
  for (const size of [FM_TRACK, ...MFM_TRACKS]) {
    const sides = data.length / (size * TI_TRACKS);
    // The first ID field is within the first gap.
    if ((sides === 1 || sides === 2) && data.subarray(0, 80).includes(0xFE)) return { size, sides };
  }
  return null;
}

function parseTracks(data: Uint8Array, size: number, sides: number): DskImage {
  const encoding = size === FM_TRACK ? 'fm' : 'mfm';
  const tracks = Array.from({ length: TI_TRACKS }, (_, c) => Array.from({ length: sides }, (_side, h) => {
    const at = (h * TI_TRACKS + c) * size;
    const sectors = scanTrack(data.subarray(at, at + size));
    return sectors.length > 0 ? track(sectors, encoding) : null;
  }));
  return image(tracks, sides, 'TI-99/4A');
}

/** Whether a dump's first sector is a TI disk's own, with DSK after the disk's name
 *  and size. The name comes first, so it can look like another format's signature. */
export const hasTiVolume = (data: Uint8Array): boolean =>
  data[0x0D] === 0x44 && data[0x0E] === 0x53 && data[0x0F] === 0x4B;

/** Read a sector or track dump, or say why not. */
export function parseTiDisk(data: Uint8Array): DskImage | string {
  // By size: a track dump's is no multiple of a sector's.
  const dump = data.length % TI_SECTOR_SIZE === 0 && geometryOf(data) ? null : trackDumpSides(data);
  if (dump) return parseTracks(data, dump.size, dump.sides);
  const geometry = geometryOf(data);
  return geometry ? parseSectors(data, geometry) : `${data.length} bytes is not the size of a TI-99/4A disk image`;
}

/** Whether TI's own controller can read any of it: it is single density. */
export const isTiSingleDensity = (disk: DskImage): boolean =>
  disk.tracks.some(sides => sides.some(t => t !== null && t.encoding !== 'mfm'));

/** One sector by the TI's numbering, or null when the disk has not got it. */
function sectorData(disk: DskImage, n: number): Uint8Array | null {
  const tracks = disk.tracks.length, perTrack = disk.tracks[0]?.[0]?.sectors.length ?? 0;
  if (perTrack === 0) return null;
  const along = Math.floor(n / perTrack);
  const side = along < tracks ? 0 : 1;
  const t = disk.tracks[side === 0 ? along : 2 * tracks - 1 - along]?.[side];
  return t?.sectors[t.sectorMap.get(n % perTrack) ?? -1]?.data ?? null;
}

/** The names in a disk's directory; none when it cannot be read. */
export function tiDiskFiles(disk: DskImage): string[] {
  const directory = sectorData(disk, 1);
  const names: string[] = [];
  for (let at = 0; directory && at + 2 <= directory.length; at += 2) {
    const n = (directory[at] << 8) | directory[at + 1];
    if (n === 0) break;
    const file = sectorData(disk, n);
    if (file) names.push(String.fromCharCode(...file.subarray(0, 10)).trimEnd());
  }
  return names;
}

/** Write a sector dump, or null for a disk that does not fit one: a missing track,
 *  or sectors of another number or size. */
export function serializeTiDisk(disk: DskImage): Uint8Array | null {
  const sectors = disk.tracks[0]?.[0]?.sectors.length ?? 0;
  const g: Geometry = { tracks: disk.tracks.length, sides: disk.numSides, sectors };
  if (!INTERLEAVE[sectors]) return null;
  const out = new Uint8Array(g.tracks * g.sides * sectors * TI_SECTOR_SIZE);
  for (let c = 0; c < g.tracks; c++) {
    for (let h = 0; h < g.sides; h++) {
      const t = disk.tracks[c]?.[h];
      if (!t || t.sectors.length !== sectors) return null;
      for (let r = 0; r < sectors; r++) {
        const s = t.sectors[t.sectorMap.get(r) ?? -1];
        if (!s || s.c !== c || s.data.length !== TI_SECTOR_SIZE || s.st1 !== 0 || s.st2 !== 0) return null;
        out.set(s.data, (firstSector(g, c, h) + r) * TI_SECTOR_SIZE);
      }
    }
  }
  return out;
}

/** A sector dump of a new disk, as the Disk Manager leaves one: named, and empty. */
export function blankTiDisk(sides: 1 | 2 = 1, name = 'BLANK'): Uint8Array {
  const sectors = TI_TRACKS * TI_SECTORS * sides;
  const out = new Uint8Array(sectors * TI_SECTOR_SIZE).fill(FILLER);
  // The first two sectors are the volume's own and the directory's.
  out.fill(0, 0, 2 * TI_SECTOR_SIZE);
  out.set(new TextEncoder().encode(name.toUpperCase().slice(0, 10).padEnd(10)));
  out.set([sectors >> 8, sectors & 0xFF, TI_SECTORS, 0x44, 0x53, 0x4B, 0x20, TI_TRACKS, sides, 1], 0x0A);
  out[0x38] = 0x03;
  // Sectors the disk has not got are marked as in use.
  out.fill(0xFF, 0x38 + sectors / 8, TI_SECTOR_SIZE);
  return out;
}
