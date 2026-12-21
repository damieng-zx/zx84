/**
 * Dragon and TRS-80 Color Computer disk images: JVC (Jeff Vavasour's format, `.dsk` and
 * `.os9`) and VDK (PC-Dragon's, `.vdk`). Both are sector dumps in track order,
 * each track's sides one after the other. A `.dsk` may instead hold a DMK
 * track image (dmk.ts), told apart by its header.
 *
 * JVC: the header is the file's length modulo 256, 0 to 255 bytes. Its bytes,
 * each defaulting when the header is too short to hold it:
 *   0  sectors per track    18
 *   1  sides                 1
 *   2  sector size code      1 (size = 128 << code: 256 bytes)
 *   3  first sector ID       1
 *   4  sector attributes     0 (nonzero: an attribute byte before each sector)
 * so a plain Disk BASIC disk, 35 tracks of 18 × 256-byte sectors, has no
 * header at all. Images with attribute bytes are refused (not seen yet).
 *
 * VDK: a header starting "dk", its length (little-endian) in bytes 2-3, the
 * track count in byte 8 and the side count in byte 9; then 18 × 256-byte
 * sectors a track side, numbered from 1. See the Dragon Archive's
 * Tape/Disk Preservation notes.
 *
 * Standard Dragon disks save as VDK. JVC exports use the shortest header
 * that describes their geometry. A disk whose tracks are not
 * all alike (a DMK, a protected disk, or one formatted another way) saves as an
 * extended DSK, which keeps every track as it is.
 */

import type { DskImage, DskSector, DskTrack } from './disk-image.ts';
import { looksLikeDmk } from './trs80-jv.ts';

/** A Disk BASIC disk: 35 tracks, one side, 18 sectors of 256 bytes. */
export const COCO_TRACKS = 35;
export const COCO_SECTORS = 18;
export const COCO_SECTOR_SIZE = 256;

const JVC_DEFAULTS = [COCO_SECTORS, 1, 1, 1, 0] as const;
const VDK_MAGIC = [0x64, 0x6B]; // "dk"

export interface JvcGeometry {
  sectorsPerTrack: number;
  sides: number;
  sizeCode: number;
  firstSector: number;
}

export type CocoDiskFormat = 'jvc' | 'vdk' | 'dmk';

/** Which container `data` is. A `.vdk` header and a DMK header are looked
 *  for first; anything else is JVC, whose header is whatever is left over. */
export function detectCocoDisk(data: Uint8Array): CocoDiskFormat {
  if (data.length >= 12 && data[0] === VDK_MAGIC[0] && data[1] === VDK_MAGIC[1]) return 'vdk';
  if (looksLikeDmk(data)) return 'dmk';
  return 'jvc';
}

function makeTrack(sectors: DskSector[]): DskTrack {
  const sectorMap = new Map<number, number>();
  sectors.forEach((s, i) => { if (!sectorMap.has(s.r)) sectorMap.set(s.r, i); });
  return { sectors, sectorMap, gap3: 0x18, filler: 0xFF };
}

/** Lay `body` out as tracks of `geom`, track-major with the sides in turn. A
 *  sector the file stops short of is not there (the track ends early). */
function sectorDump(body: Uint8Array, geom: JvcGeometry, diskFormat: string): DskImage {
  const size = 128 << geom.sizeCode;
  const perSide = geom.sectorsPerTrack * size;
  const sideCount = Math.ceil(body.length / perSide);
  const numTracks = Math.ceil(sideCount / geom.sides);
  const tracks: (DskTrack | null)[][] = [];
  let off = 0;
  for (let c = 0; c < numTracks; c++) {
    const sides: (DskTrack | null)[] = [];
    for (let h = 0; h < geom.sides; h++) {
      const sectors: DskSector[] = [];
      for (let i = 0; i < geom.sectorsPerTrack && off + size <= body.length; i++, off += size) {
        sectors.push({
          c, h, r: (geom.firstSector + i) & 0xFF, n: geom.sizeCode, st1: 0, st2: 0,
          data: body.slice(off, off + size),
        });
      }
      sides.push(sectors.length > 0 ? makeTrack(sectors) : null);
    }
    tracks.push(sides);
  }
  return {
    format: 'standard', numTracks, numSides: geom.sides, tracks,
    diskFormat, protection: '',
  };
}

/** The geometry a JVC header of `header.length` bytes gives. */
export function jvcGeometry(header: Uint8Array): JvcGeometry {
  const at = (i: number) => (i < header.length ? header[i] : JVC_DEFAULTS[i]);
  return { sectorsPerTrack: at(0), sides: at(1), sizeCode: at(2), firstSector: at(3) };
}

/** Parse a JVC image, or say why not. */
export function parseJvc(data: Uint8Array): DskImage | string {
  const headerLen = data.length % 256;
  const header = data.subarray(0, headerLen);
  if (headerLen > 4 && header[4] !== 0) return 'its sectors carry attribute bytes, which are not supported';
  const geom = jvcGeometry(header);
  if (geom.sectorsPerTrack === 0) return 'its header gives 0 sectors a track';
  if (geom.sides < 1 || geom.sides > 2) return `its header gives ${geom.sides} sides`;
  if (geom.sizeCode > 3) return `its header gives sector size code ${geom.sizeCode}`;
  const body = data.subarray(headerLen);
  if (body.length < (128 << geom.sizeCode)) return 'it holds no whole sector';
  return sectorDump(body, geom, 'JVC');
}

/** Parse a VDK image, or say why not. */
export function parseVdk(data: Uint8Array): DskImage | string {
  if (data.length < 12 || data[0] !== VDK_MAGIC[0] || data[1] !== VDK_MAGIC[1]) return 'it has no VDK header';
  const headerLen = data[2] | (data[3] << 8);
  const sides = data[9];
  if (headerLen < 12 || headerLen > data.length) return 'its header length is wrong';
  if (sides < 1 || sides > 2) return `its header gives ${sides} sides`;
  if (data[11] & 7) return 'compressed VDK images are unsupported';
  if (data.length < headerLen + data[8] * sides * COCO_SECTORS * COCO_SECTOR_SIZE) return 'truncated VDK sector data';
  const geom = { sectorsPerTrack: COCO_SECTORS, sides, sizeCode: 1, firstSector: 1 };
  const body = data.subarray(headerLen, headerLen + data[8] * sides * COCO_SECTORS * COCO_SECTOR_SIZE);
  if (body.length < COCO_SECTOR_SIZE) return 'it holds no whole sector';
  return sectorDump(body, geom, 'VDK');
}

/** The JVC geometry every track of `image` shares, or null when its tracks
 *  differ (another sector count, size or numbering, or a gap before the last
 *  track) and only a track-level container can keep it. */
export function jvcLayout(image: DskImage): JvcGeometry | null {
  if (image.bitstream) return null;
  let geom: JvcGeometry | null = null;
  for (let c = 0; c < image.tracks.length; c++) {
    for (let h = 0; h < image.numSides; h++) {
      const t = image.tracks[c]?.[h] ?? null;
      if (!t || t.sectors.length === 0) return null;
      const first = t.sectors.reduce((m, s) => Math.min(m, s.r), 0xFF);
      const g = { sectorsPerTrack: t.sectors.length, sides: image.numSides, sizeCode: t.sectors[0].n, firstSector: first };
      for (let i = 0; i < g.sectorsPerTrack; i++) {
        const idx = t.sectorMap.get(first + i);
        if (idx === undefined) return null;
        const s = t.sectors[idx];
        if (s.n !== g.sizeCode || s.c !== c || s.data.length !== 128 << g.sizeCode || s.st1 || s.st2) return null;
      }
      if (geom === null) geom = g;
      else if (g.sectorsPerTrack !== geom.sectorsPerTrack || g.sizeCode !== geom.sizeCode
        || g.firstSector !== geom.firstSector) return null;
    }
  }
  return geom;
}

/** Serialise a disk `jvcLayout` accepts as JVC, with the shortest header that
 *  carries its geometry. */
export function serializeJvc(image: DskImage): Uint8Array {
  const geom = jvcLayout(image);
  if (!geom) throw new Error('This disk does not fit the JVC layout');
  const values = [geom.sectorsPerTrack, geom.sides, geom.sizeCode, geom.firstSector];
  let headerLen = 0;
  values.forEach((v, i) => { if (v !== JVC_DEFAULTS[i]) headerLen = i + 1; });
  return sectorBytes(image, geom, values.slice(0, headerLen));
}

/** Uncompressed VDK 1.0. The header carries geometry and write protection. */
export function serializeVdk(image: DskImage, protect = false): Uint8Array {
  const geom = jvcLayout(image);
  if (!geom || geom.sectorsPerTrack !== 18 || geom.sizeCode !== 1 || geom.firstSector !== 1
      || image.numTracks > 255 || image.numSides > 2) throw new Error('This disk does not fit the VDK layout');
  return sectorBytes(image, geom, [0x64, 0x6B, 12, 0, 0x10, 0x10, 0, 0, image.numTracks, image.numSides, Number(protect), 0]);
}

function sectorBytes(image: DskImage, geom: JvcGeometry, header: number[]): Uint8Array {
  const headerLen = header.length;
  const size = 128 << geom.sizeCode;
  const out = new Uint8Array(headerLen + image.tracks.length * geom.sides * geom.sectorsPerTrack * size);
  out.set(header);
  let off = headerLen;
  for (const sides of image.tracks) {
    for (let h = 0; h < geom.sides; h++) {
      const t = sides[h]!;
      for (let i = 0; i < geom.sectorsPerTrack; i++) {
        out.set(t.sectors[t.sectorMap.get(geom.firstSector + i)!].data, off);
        off += size;
      }
    }
  }
  return out;
}

/**
 * A disk as Disk BASIC's DSKINI0 leaves it: 35 tracks of 18 sectors, every
 * byte $FF (a free granule table and an empty directory on track 17), the
 * sectors laid round each track with DSKINI's default skip factor of 4, so
 * sector n+1 comes five places after sector n: 1, 12, 5, 16, 9, …
 */
export function formattedCocoDisk(): DskImage {
  const tracks: (DskTrack | null)[][] = [];
  for (let c = 0; c < COCO_TRACKS; c++) {
    const sectors: DskSector[] = new Array(COCO_SECTORS);
    for (let r = 1; r <= COCO_SECTORS; r++) {
      sectors[((r - 1) * 5) % COCO_SECTORS] = {
        c, h: 0, r, n: 1, st1: 0, st2: 0, data: new Uint8Array(COCO_SECTOR_SIZE).fill(0xFF),
      };
    }
    tracks.push([makeTrack(sectors)]);
  }
  return {
    format: 'standard', numTracks: COCO_TRACKS, numSides: 1, tracks,
    diskFormat: 'Disk BASIC', protection: '',
  };
}

/**
 * A blank disk, as a new one comes out of the box: no tracks formatted, so
 * DSKINI has to format it before Disk BASIC can use it. DSKINI's WRITE TRACK
 * lays its tracks down (the controller grows the image as it goes).
 */
export function blankCocoDisk(): DskImage {
  return {
    format: 'standard', numTracks: 0, numSides: 1, tracks: [],
    diskFormat: 'Unformatted', protection: '',
  };
}
