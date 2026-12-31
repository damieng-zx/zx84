/**
 * Thomson MO5 and TO7/70 disks: 16 sectors a track, numbered from 1, of 128 bytes
 * in single density or 256 in double.
 *
 * `.fd` is the sectors alone, all of side 0 and then all of side 1. Only the
 * length says what the disk is:
 *
 *    81,920  40 tracks, single density (5.25")
 *   163,840  40 tracks, double density (5.25"), or half of a 3.5" disk
 *   327,680  80 tracks (3.5"), or 40 tracks on each of two sides
 *   655,360  80 tracks on each of two sides
 *
 * `.sap` (Alexandre Pukall, 1998) is a 66-byte header, then the sectors in the
 * same order, each with four bytes ahead of its data and two after:
 *
 *   0    layout: 1 = 80 tracks, 2 = 40 tracks single density, 3 = 40 tracks double
 *        density; 80 more for two sides
 *   1-65 the signature below
 *
 *   0    bits 0-1 the sector's length, bit 2 set for an odd one (see `ODD_SECTOR`)
 *   1    not used
 *   2    track
 *   3    sector
 *   4-   the data, every byte XORed with B3
 *   end  CRC of the four bytes and the plain data, high byte first
 *
 * The CRC is the reflected form of the disk controller's own, starting from FFFF.
 * The layout and the CRC were checked against 282,880 sectors of real images.
 */

import { sectorDam, type DskImage, type DskSector, type DskTrack } from './disk-image.ts';

export const THOMSON_SECTORS = 16;
const SECTORS = THOMSON_SECTORS;

type Density = 'fm' | 'mfm';
const sectorBytes = (density: Density) => density === 'fm' ? 128 : 256;
/** Bytes on one side of 40 double-density tracks. */
const SIDE_40 = 40 * SECTORS * 256;

/** The sectors' numbers in the order they pass the head, each `step` places after
 *  the one before it, or in the next free place. */
function interleaved(step: number): readonly number[] {
  const order = new Array<number>(SECTORS).fill(0);
  for (let r = 1, at = 0; r <= SECTORS; r++, at = (at + step) % SECTORS) {
    while (order[at] !== 0) at = (at + 1) % SECTORS;
    order[at] = r;
  }
  return order;
}

/** The files do not say what the order is. This is what DSKINI lays down when it is
 *  not told otherwise: with a step of 4 from Disk BASIC 1.0 in single density and
 *  of 7 from 1.1 in double. */
const PHYSICAL_ORDER: Readonly<Record<Density, readonly number[]>> = { fm: interleaved(4), mfm: interleaved(7) };

function buildTrack(sectors: DskSector[], encoding: Density): DskTrack {
  const sectorMap = new Map<number, number>();
  sectors.forEach((s, i) => sectorMap.set(s.r, i));
  return { sectors, sectorMap, gap3: encoding === 'fm' ? 12 : 44, filler: 0xE5, encoding };
}

function inPhysicalOrder(sectors: readonly DskSector[], density: Density): DskSector[] {
  const rank = (s: DskSector) => {
    const at = PHYSICAL_ORDER[density].indexOf(s.r);
    return at < 0 ? SECTORS : at;
  };
  return [...sectors].sort((a, b) => rank(a) - rank(b));
}

function buildImage(numTracks: number, numSides: number, track: (cylinder: number, side: number) => DskTrack): DskImage {
  const tracks: DskTrack[][] = [];
  for (let c = 0; c < numTracks; c++) {
    tracks.push(Array.from({ length: numSides }, (_, side) => track(c, side)));
  }
  return { format: 'standard', numTracks, numSides, tracks, diskFormat: 'Thomson', protection: '' };
}

// ── .fd ─────────────────────────────────────────────────────────────────

interface Geometry { readonly tracks: number; readonly sides: number; readonly density: Density }

/** The directory's track and the sector of its block table, which has a byte for
 *  each half track after a first byte of 0. FE marks a half track that is in use. */
const DIRECTORY_TRACK = 20;
const TABLE_AT = (DIRECTORY_TRACK * SECTORS + 1) * 256;
const DIRECTORY_BLOCK = 1 + DIRECTORY_TRACK * 2;

/** Whether 40 double-density tracks hold a disk of their own: the block table has
 *  the directory's own track in use. */
function isVolume(side: Uint8Array): boolean {
  return side[TABLE_AT] === 0
    && side[TABLE_AT + DIRECTORY_BLOCK] === 0xFE && side[TABLE_AT + DIRECTORY_BLOCK + 1] === 0xFE;
}

function fdGeometry(data: Uint8Array): Geometry | null {
  switch (data.length) {
    case SIDE_40 / 2: return { tracks: 40, sides: 1, density: 'fm' };
    case SIDE_40: return { tracks: 40, sides: 1, density: 'mfm' };
    // DOS treats each side as a disk, so a second one half way through means two
    // sides of 40 tracks.
    case SIDE_40 * 2: return isVolume(data.subarray(SIDE_40))
      ? { tracks: 40, sides: 2, density: 'mfm' } : { tracks: 80, sides: 1, density: 'mfm' };
    case SIDE_40 * 4: return { tracks: 80, sides: 2, density: 'mfm' };
    default: return null;
  }
}

/** Null for a length no Thomson disk has. */
export function parseThomsonFd(data: Uint8Array): DskImage | null {
  const g = fdGeometry(data);
  if (!g) return null;
  const size = sectorBytes(g.density);
  return buildImage(g.tracks, g.sides, (c, side) => {
    const base = (side * g.tracks + c) * SECTORS * size;
    return buildTrack(PHYSICAL_ORDER[g.density].map((r) => ({
      c, h: 0, r, n: g.density === 'fm' ? 0 : 1, st1: 0, st2: 0,
      data: data.slice(base + (r - 1) * size, base + r * size),
    })), g.density);
  });
}

/** Sectors 1 to 16 in order, if that is all the track has and all are ordinary. */
function plainSectors(track: DskTrack | null | undefined, density: Density): DskSector[] | null {
  if (!track || track.sectors.length !== SECTORS || track.encoding !== density) return null;
  const sorted = [...track.sectors].sort((a, b) => a.r - b.r);
  return sorted.every((s, i) => s.r === i + 1 && s.data.length === sectorBytes(density)
    && s.st1 === 0 && s.st2 === 0 && !s.copies) ? sorted : null;
}

/** The tracks up to the last one that is formatted. */
function usedTracks(image: DskImage): number {
  let used = image.numTracks;
  while (used > 0 && !image.tracks[used - 1]?.some((t) => t && t.sectors.length > 0)) used--;
  return used;
}

/** Null when a list of sectors cannot say what the disk is. */
export function serializeThomsonFd(image: DskImage): Uint8Array | null {
  const density = image.tracks[0]?.[0]?.encoding;
  if (!density) return null;
  const used = usedTracks(image);
  const parts: Uint8Array[] = [];
  for (let side = 0; side < image.numSides; side++) {
    for (let c = 0; c < used; c++) {
      const sectors = plainSectors(image.tracks[c]?.[side], density);
      if (!sectors) return null;
      parts.push(...sectors.map((s) => s.data));
    }
  }
  const out = new Uint8Array(parts.length * sectorBytes(density));
  parts.forEach((p, i) => out.set(p, i * p.length));
  // Only if it will be read back as the disk it is.
  const g = fdGeometry(out);
  return g && g.tracks === used && g.sides === image.numSides && g.density === density ? out : null;
}

// ── .sap ────────────────────────────────────────────────────────────────

const SAP_HEADER = 66;
const SAP_SIGNATURE = "SYSTEME D'ARCHIVAGE PUKALL S.A.P. (c) Alexandre PUKALL Avril 1998";
const SAP_KEY = 0xB3;
const SAP_TWO_SIDES = 0x80;

/** A sector's length by the low two bits of its first byte, in 128 or 256 bytes. */
const SAP_UNITS: readonly number[] = [1, 1, 4, 2];
/**
 * All 328 of these in the images checked hold nothing but F7, a byte the controller
 * cannot format a disk with. What they stood for on the original disk is not known.
 * They are kept as deleted data, so that they are saved as they came.
 */
const ODD_SECTOR = 0x04;

const CRC_TABLE = Uint16Array.from({ length: 256 }, (_, i) => {
  let c = i;
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? (c >> 1) ^ 0x8408 : c >> 1;
  return c;
});

/** The CRC of a sector: its four bytes, then its plain data. */
export function sapCrc(head: Uint8Array, data: Uint8Array): number {
  let crc = 0xFFFF;
  for (const part of [head, data]) {
    for (const b of part) crc = (crc >> 8) ^ CRC_TABLE[(crc ^ b) & 0xFF];
  }
  return crc;
}

export function isSap(data: Uint8Array): boolean {
  if (data.length < SAP_HEADER) return false;
  for (let i = 0; i < SAP_SIGNATURE.length; i++) {
    if (data[i + 1] !== SAP_SIGNATURE.charCodeAt(i)) return false;
  }
  return true;
}

function sapGeometry(first: number): Geometry | null {
  const sides = first & SAP_TWO_SIDES ? 2 : 1;
  switch (first & ~SAP_TWO_SIDES) {
    case 1: return { tracks: 80, sides, density: 'mfm' };
    case 2: return { tracks: 40, sides, density: 'fm' };
    case 3: return { tracks: 40, sides, density: 'mfm' };
    default: return null;
  }
}

/** Throws a message for the user when the file is not whole. */
export function parseSap(data: Uint8Array): DskImage {
  if (!isSap(data)) throw new Error('it is not a .sap disk');
  const g = sapGeometry(data[0]);
  if (!g) throw new Error('its .sap header has an unknown disk type');
  let at = SAP_HEADER;
  const read: DskTrack[] = [];
  for (let t = 0; t < g.tracks * g.sides; t++) {
    const size = sectorBytes(g.density);
    const sectors: DskSector[] = [];
    for (let filled = 0; filled < SECTORS;) {
      const head = data.subarray(at, at + 4);
      const units = SAP_UNITS[head[0] & 3];
      const end = at + 4 + units * size;
      if (end + 2 > data.length) throw new Error('the .sap file has been cut short');
      const plain = data.slice(at + 4, end).map((b) => b ^ SAP_KEY);
      // A sector whose CRC is wrong is read as the controller would read it.
      const crcError = sapCrc(head, plain) === (data[end] << 8 | data[end + 1]) ? 0 : 0x20;
      sectors.push({
        c: head[2], h: 0, r: head[3], n: Math.log2(plain.length / 128),
        st1: crcError, st2: crcError | (head[0] & ODD_SECTOR ? 0x40 : 0), data: plain,
      });
      filled += units;
      at = end + 2;
    }
    read.push(buildTrack(inPhysicalOrder(sectors, g.density), g.density));
  }
  return buildImage(g.tracks, g.sides, (c, side) => read[side * g.tracks + c]);
}

/** Null when a `.sap` file cannot say what the disk is. */
export function serializeSap(image: DskImage): Uint8Array | null {
  const density = image.tracks[0]?.[0]?.encoding;
  const tracks = usedTracks(image);
  const type = density === 'mfm' ? { 80: 1, 40: 3 }[tracks] : density === 'fm' && tracks === 40 ? 2 : undefined;
  if (!density || !type) return null;
  const size = sectorBytes(density);
  const out: number[] = [type | (image.numSides === 2 ? SAP_TWO_SIDES : 0)];
  for (const ch of SAP_SIGNATURE) out.push(ch.charCodeAt(0));
  for (let side = 0; side < image.numSides; side++) {
    for (let c = 0; c < tracks; c++) {
      const track = image.tracks[c]?.[side];
      if (!track || track.encoding !== density) return null;
      let filled = 0;
      for (const s of [...track.sectors].sort((a, b) => a.r - b.r)) {
        const units = s.data.length / size;
        const code = units === 1 ? 0 : SAP_UNITS.indexOf(units);
        if (code < 0 || s.copies) return null;
        const head = Uint8Array.of(code | (sectorDam(s) === 0xF8 ? ODD_SECTOR : 0), 0, s.c, s.r);
        const crc = sapCrc(head, s.data) ^ (s.st2 & 0x20 ? 0xFFFF : 0);
        out.push(...head);
        for (const b of s.data) out.push(b ^ SAP_KEY);
        out.push(crc >> 8, crc & 0xFF);
        filled += units;
      }
      if (filled !== SECTORS) return null;
    }
  }
  return Uint8Array.from(out);
}

// ── A new disk ──────────────────────────────────────────────────────────

/** A 5.25" disk with both its sides formatted as DSKINI leaves them, as a `.fd`. */
export function blankThomsonDisk(): Uint8Array {
  const out = new Uint8Array(SIDE_40 * 2).fill(0xE5);
  for (let base = 0; base < out.length; base += SIDE_40) {
    const directory = base + DIRECTORY_TRACK * SECTORS * 256;
    out.fill(0xFF, directory, directory + SECTORS * 256);
    out[base + TABLE_AT] = 0;
    out.fill(0xFE, base + TABLE_AT + DIRECTORY_BLOCK, base + TABLE_AT + DIRECTORY_BLOCK + 2);
  }
  return out;
}
