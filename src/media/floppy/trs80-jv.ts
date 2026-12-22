/**
 * TRS-80 disk images in Jeff Vavasour's JV1 and JV3 formats, plus the
 * detection that tells them (and DMK, dmk.ts) apart. Format details follow
 * Tim Mann's "TRS-80 Emulator Disk Formats" notes (tim-mann.org/trs80/dskspec).
 *
 * JV1: a bare array of 256-byte sectors, 10 a track (numbered 0-9), one side,
 * single density. Every sector of track 17 carries the 0xFA data address mark
 * of a Model I TRSDOS directory; the rest carry 0xFB. The format has no track
 * count: files are often cut short after the last track in use (LDOS's own
 * second disk is 32 tracks of a 35-track disk), so a short image is read as
 * 40 tracks, the rest freshly formatted (0xE5), and trailing blank tracks are
 * cut again on save.
 *
 * JV3: a block of 2901 three-byte sector headers (track, sector, flags), a
 * write-protect byte at 0x21FF (0x00 = protected), then each header's data
 * block in header order, tightly packed. A second header block follows the
 * first block's data if the file is long enough to hold one. Flags:
 *   0x80 double density   0x60 data address mark   0x10 side 1
 *   0x08 data CRC error   0x04 non-IBM (xtrs)      0x03 size code
 * A used sector's IBM size code is (flags & 3) ^ 1, a free one's ^ 2. A free
 * header has track and sector 0xFF and still owns a data block (of its free
 * size), though files are normally cut short after the last used sector.
 * Address marks, by density:
 *   code  single  double
 *   0x00  FB      FB
 *   0x20  FA      F8
 *   0x40  F9      (unused)
 *   0x60  F8      (unused)
 */

import { sectorDam, setSectorDam, type DskImage, type DskSector, type DskTrack } from './disk-image.ts';

const JV1_SECTOR = 256;
const JV1_SECTORS = 10;
const JV1_TRACK_BYTES = JV1_SECTOR * JV1_SECTORS;
/** The Model I TRSDOS directory track. */
const DIRECTORY_TRACK = 17;
/** Tracks a JV1 image is padded to: the most a Model I DOS formats. */
const JV1_MIN_TRACKS = 40;
/** The byte a TRS-80 DOS formats sector data with. */
const FORMAT_FILL = 0xE5;

const JV3_HEADERS = 2901;
/** Header block size: 2901 × 3 bytes, then the write-protect byte. */
const JV3_BLOCK = JV3_HEADERS * 3 + 1;
const JV3_WP = JV3_HEADERS * 3;
const JV3_DENSITY = 0x80;
const JV3_DAM = 0x60;
const JV3_SIDE = 0x10;
const JV3_ERROR = 0x08;
const JV3_FREE = 0xFF;

export type Trs80DiskFormat = 'jv1' | 'jv3' | 'dmk';

/** ST1/ST2 for a data CRC error, the DSK convention the FDC cores read. */
const CRC_ST1 = 0x20;
const CRC_ST2 = 0x20;

function makeTrack(sectors: DskSector[], encoding: 'fm' | 'mfm' | undefined): DskTrack {
  const sectorMap = new Map<number, number>();
  sectors.forEach((s, i) => { if (!sectorMap.has(s.r)) sectorMap.set(s.r, i); });
  return { sectors, sectorMap, gap3: encoding === 'mfm' ? 0x18 : 0x0C, filler: 0xE5, encoding };
}

/** The encoding a track's sectors share, or undefined for a mixed track
 *  (readable in either density, see DskTrack.encoding). */
export function trackEncoding(dd: boolean[]): 'fm' | 'mfm' | undefined {
  if (dd.length === 0) return undefined;
  if (dd.every(x => x)) return 'mfm';
  if (dd.every(x => !x)) return 'fm';
  return undefined;
}

// ── JV1 ─────────────────────────────────────────────────────────────────────

/** Parse a JV1 image: a whole number of 256-byte sectors, at least one. */
export function parseJv1(data: Uint8Array): DskImage | null {
  if (data.length === 0 || data.length % JV1_SECTOR !== 0) return null;
  const numTracks = Math.max(JV1_MIN_TRACKS, Math.ceil(data.length / JV1_TRACK_BYTES));
  const tracks: (DskTrack | null)[][] = [];
  for (let t = 0; t < numTracks; t++) {
    const sectors: DskSector[] = [];
    for (let s = 0; s < JV1_SECTORS; s++) {
      const off = t * JV1_TRACK_BYTES + s * JV1_SECTOR;
      const bytes = new Uint8Array(JV1_SECTOR).fill(FORMAT_FILL);
      if (off < data.length) bytes.set(data.subarray(off, off + JV1_SECTOR));
      const sec: DskSector = { c: t, h: 0, r: s, n: 1, st1: 0, st2: 0, data: bytes };
      if (t === DIRECTORY_TRACK) setSectorDam(sec, 0xFA);
      sectors.push(sec);
    }
    tracks.push([makeTrack(sectors, 'fm')]);
  }
  return {
    format: 'extended', numTracks, numSides: 1, tracks,
    diskFormat: 'TRS-80 JV1', protection: '',
  };
}

/**
 * Whether JV1 can hold `image` without losing anything: one side, every track
 * sectors 0-9 of 256 bytes in single density, no CRC errors, and 0xFB marks
 * off the directory track (JV1 gives track 17 0xFA whatever was written).
 */
export function fitsJv1(image: DskImage): boolean {
  if (image.numSides !== 1) return false;
  for (let t = 0; t < image.numTracks; t++) {
    const track = image.tracks[t]?.[0];
    if (!track || track.encoding === 'mfm' || track.sectors.length !== JV1_SECTORS) return false;
    for (let s = 0; s < JV1_SECTORS; s++) {
      const sec = track.sectors[s];
      if (sec.r !== s || sec.c !== t || sec.h !== 0 || sec.data.length !== JV1_SECTOR) return false;
      if ((sec.st1 & CRC_ST1) || (sec.st2 & CRC_ST2)) return false;
      if (t !== DIRECTORY_TRACK && sectorDam(sec) !== 0xFB) return false;
    }
  }
  return true;
}

/** Write `image` as JV1, without trailing tracks that hold nothing but
 *  freshly formatted sectors. */
export function serializeJv1(image: DskImage): Uint8Array {
  let tracks = image.numTracks;
  const blank = (t: number) => (image.tracks[t]?.[0]?.sectors ?? []).every(sec => sec.data.every(b => b === FORMAT_FILL));
  while (tracks > 1 && blank(tracks - 1)) tracks--;
  const out = new Uint8Array(tracks * JV1_TRACK_BYTES);
  for (let t = 0; t < tracks; t++) {
    const track = image.tracks[t]?.[0];
    for (const sec of track?.sectors ?? []) {
      if (sec.r < JV1_SECTORS) out.set(sec.data.subarray(0, JV1_SECTOR), t * JV1_TRACK_BYTES + sec.r * JV1_SECTOR);
    }
  }
  return out;
}

// ── JV3 ─────────────────────────────────────────────────────────────────────

function jv3Mark(flags: number): number {
  const code = (flags & JV3_DAM) >> 5;
  if (flags & JV3_DENSITY) return code === 1 ? 0xF8 : 0xFB;
  return 0xFB - code;
}

function jv3MarkCode(mark: number, dd: boolean): number {
  if (dd) return mark === 0xF8 || mark === 0xF9 ? 0x20 : 0x00;
  return (0xFB - mark) << 5;
}

interface Jv3Parsed { image: DskImage; writeProtected: boolean }

/** Parse a JV3 image. Null if it is too short to hold the first header block. */
export function parseJv3(data: Uint8Array): Jv3Parsed | null {
  if (data.length < JV3_BLOCK) return null;
  const writeProtected = data[JV3_WP] === 0x00;
  /** Sectors, and their densities, by `${track}:${side}`, in file order. */
  const bins = new Map<string, { sectors: DskSector[]; dd: boolean[] }>();
  let numTracks = 0, numSides = 1;
  let block = 0;
  while (block + JV3_BLOCK <= data.length) {
    let off = block + JV3_BLOCK;
    for (let i = 0; i < JV3_HEADERS; i++) {
      const h = block + i * 3;
      const track = data[h], sector = data[h + 1], flags = data[h + 2];
      const free = track === JV3_FREE;
      const n = free ? (flags & 3) ^ 2 : (flags & 3) ^ 1;
      const size = 128 << n;
      if (!free && off < data.length) {
        const bytes = new Uint8Array(size);
        bytes.set(data.subarray(off, Math.min(off + size, data.length)));
        const side = (flags & JV3_SIDE) ? 1 : 0;
        const dd = (flags & JV3_DENSITY) !== 0;
        const sec: DskSector = { c: track, h: side, r: sector, n, st1: 0, st2: 0, data: bytes };
        setSectorDam(sec, jv3Mark(flags));
        if (flags & JV3_ERROR) { sec.st1 |= CRC_ST1; sec.st2 |= CRC_ST2; }
        const key = `${track}:${side}`;
        let bin = bins.get(key);
        if (!bin) { bin = { sectors: [], dd: [] }; bins.set(key, bin); }
        bin.sectors.push(sec);
        bin.dd.push(dd);
        numTracks = Math.max(numTracks, track + 1);
        numSides = Math.max(numSides, side + 1);
      }
      off += size;
    }
    // The second header block, if the file runs on past the first's data.
    block = off;
  }
  if (bins.size === 0) {
    // A freshly made, unformatted disk: no sectors at all.
    return { image: { format: 'extended', numTracks: 0, numSides: 1, tracks: [], diskFormat: 'TRS-80 JV3', protection: '' }, writeProtected };
  }
  const tracks: (DskTrack | null)[][] = [];
  for (let t = 0; t < numTracks; t++) {
    const sides: (DskTrack | null)[] = [];
    for (let s = 0; s < numSides; s++) {
      const bin = bins.get(`${t}:${s}`);
      sides.push(bin ? makeTrack(bin.sectors, trackEncoding(bin.dd)) : null);
    }
    tracks.push(sides);
  }
  return {
    image: { format: 'extended', numTracks, numSides, tracks, diskFormat: 'TRS-80 JV3', protection: '' },
    writeProtected,
  };
}

/**
 * Write `image` as JV3. A track recorded in one density is written in it; a
 * mixed or untagged track (one the FDC reads in either) is written single
 * density. The file stops after the last used sector, as the format asks.
 */
export function serializeJv3(image: DskImage, writeProtected = false): Uint8Array {
  const entries: { head: [number, number, number]; data: Uint8Array }[] = [];
  for (let t = 0; t < image.numTracks; t++) {
    for (let s = 0; s < image.numSides; s++) {
      const track = image.tracks[t]?.[s];
      if (!track) continue;
      const dd = track.encoding === 'mfm';
      for (const sec of track.sectors) {
        const n = Math.min(sec.n & 0xFF, 3);
        let flags = (dd ? JV3_DENSITY : 0) | jv3MarkCode(sectorDam(sec), dd) | ((n ^ 1) & 3);
        if (s === 1) flags |= JV3_SIDE;
        if ((sec.st2 & CRC_ST2) || (sec.st1 & CRC_ST1)) flags |= JV3_ERROR;
        const data = new Uint8Array(128 << n);
        data.set(sec.data.subarray(0, data.length));
        entries.push({ head: [t, sec.r & 0xFF, flags], data });
      }
    }
  }
  const blocks = Math.max(1, Math.ceil(entries.length / JV3_HEADERS));
  let total = blocks * JV3_BLOCK;
  for (const e of entries) total += e.data.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (let b = 0; b < blocks; b++) {
    const chunk = entries.slice(b * JV3_HEADERS, (b + 1) * JV3_HEADERS);
    // Free 256-byte headers: track and sector 0xFF, flags 0xFC | (1 ^ 2).
    out.fill(0xFF, off, off + JV3_HEADERS * 3);
    chunk.forEach((e, i) => out.set(e.head, off + i * 3));
    out[off + JV3_WP] = writeProtected ? 0x00 : 0xFF;
    off += JV3_BLOCK;
    for (const e of chunk) { out.set(e.data, off); off += e.data.length; }
  }
  return out;
}

// ── Detection ───────────────────────────────────────────────────────────────

/** Whether `data` has the shape of a DMK image (see dmk.ts). */
export function looksLikeDmk(data: Uint8Array): boolean {
  if (data.length < 16) return false;
  if (data[0] !== 0x00 && data[0] !== 0xFF) return false;
  for (let i = 0x0C; i < 0x10; i++) if (data[i] !== 0) return false;
  const tracks = data[1];
  const trackLen = data[2] | (data[3] << 8);
  if (tracks === 0 || trackLen < 0x80 + 0x100 || trackLen > 0x4000) return false;
  const sides = (data[4] & 0x10) ? 1 : 2;
  // A DMK holds every track it declares; allow a trailing partial track.
  return data.length >= 16 + (tracks * sides - 1) * trackLen;
}

/**
 * Which TRS-80 format `data` is, in xtrs's order: DMK by its header; a file
 * starting 00 FE (a Model I boot sector) is JV1; a JV3 write-protect byte
 * (00 or FF at 0x21FF) is JV3; anything else that is a whole number of
 * sectors is JV1.
 */
export function detectTrs80Disk(data: Uint8Array): Trs80DiskFormat | null {
  if (looksLikeDmk(data)) return 'dmk';
  if (data.length >= 2 && data[0] === 0x00 && data[1] === 0xFE && data.length % JV1_SECTOR === 0) return 'jv1';
  if (data.length >= JV3_BLOCK && (data[JV3_WP] === 0x00 || data[JV3_WP] === 0xFF)) return 'jv3';
  if (data.length > 0 && data.length % JV1_SECTOR === 0) return 'jv1';
  return null;
}
