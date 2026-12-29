/**
 * Teledisk disk images (.td0).
 *
 * Sydex's Teledisk archived a floppy as a list of tracks, each a list of
 * sectors carrying their CHRN, a flags byte and a compressed data field. It is
 * how a lot of CP/M software — including the Amstrad PCW boot discs — was
 * preserved, so the PCW reads it even though nothing else in this codebase
 * writes it.
 *
 * The file is:
 *
 *   12-byte header ─ 'TD' (stored plain) or 'td' (everything after the header
 *                    has Teledisk's "advanced compression": td0-compression.ts)
 *   comment block  ─ optional, present when header[7] bit 7 is set
 *   track records  ─ until a track whose sector count is 0xFF (end of file)
 *
 * Three CRC-16s guard the file (poly 0xA097, MSB-first, init 0): one over the
 * header, one per track header, and one per sector's *decoded* data. The last
 * is the useful one — it validates the decompressor and the data encodings
 * together, so a wrong bit anywhere shows up immediately rather than as a
 * subtly corrupt disc. We check it and mark a failing sector as a data error
 * rather than rejecting the file, which is what a real FDC would report.
 *
 * Materialised as the shared DskImage so the uPD765A core, the disk UI and the
 * floppy-sound code are all reused unchanged.
 */

import type { DskImage, DskTrack, DskSector } from './disk-image.ts';
import { detectDiskFormat, detectProtection, isFlippyDisk } from './disk-detect.ts';
import { decompressTd0 } from './td0-compression.ts';

/** CP/M's formatted-but-empty byte, and the +3/PCW format gap — TD0 records
 *  neither, so mounted images use the same defaults `blankDisk` writes. */
const FILLER = 0xE5;
const GAP3 = 82;

// ── Teledisk CRC-16 ─────────────────────────────────────────────────────────

/** CRC-16 with polynomial 0xA097, MSB-first, initial value 0. */
export function td0Crc(data: Uint8Array): number {
  let crc = 0;
  for (const b of data) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0xA097) & 0xFFFF : (crc << 1) & 0xFFFF;
    }
  }
  return crc & 0xFFFF;
}

// ── Sector data encodings ───────────────────────────────────────────────────

/**
 * Expand one sector's stored data field. Teledisk picks whichever of three
 * encodings is smallest for the sector: a straight copy, one 2-byte pattern
 * repeated to fill the sector, or a run-length scheme alternating literal runs
 * with repeated multi-byte patterns.
 */
function expandSector(src: Uint8Array, encoding: number, size: number): Uint8Array {
  const out = new Uint8Array(size).fill(FILLER);

  if (encoding === 0) {
    out.set(src.subarray(0, Math.min(src.length, size)));
    return out;
  }

  if (encoding === 1) {
    if (src.length < 4) throw new Error('TD0: truncated repeat-encoded sector');
    const count = src[0] | (src[1] << 8);
    const a = src[2], b = src[3];
    let o = 0;
    for (let i = 0; i < count && o < size; i++) {
      out[o++] = a;
      if (o < size) out[o++] = b;
    }
    return out;
  }

  if (encoding === 2) {
    let i = 0, o = 0;
    while (i < src.length && o < size) {
      const kind = src[i++];
      if (kind === 0) {
        // Literal run: a count, then that many bytes verbatim.
        const n = src[i++];
        for (let k = 0; k < n && o < size; k++) out[o++] = src[i++];
      } else {
        // Repeat run: a 2×kind-byte pattern, repeated n times.
        const n = src[i++];
        const width = kind * 2;
        const pattern = src.subarray(i, i + width);
        i += width;
        for (let k = 0; k < n; k++) {
          for (let m = 0; m < pattern.length && o < size; m++) out[o++] = pattern[m];
        }
      }
    }
    return out;
  }

  throw new Error(`TD0: unknown sector encoding ${encoding}`);
}

// ── Sector flags ────────────────────────────────────────────────────────────

const FLAG_CRC_ERROR = 0x02;   // data field failed its CRC when dumped
const FLAG_DELETED = 0x04;     // deleted-data address mark
const FLAG_SKIPPED = 0x10;     // not dumped; no data field stored
const FLAG_NO_DATA = 0x20;     // no data address mark found on the disc
const FLAG_NO_ID = 0x40;       // no ID field found

/** A sector carries a stored data field unless it was skipped or had none. */
function hasDataField(flags: number): boolean {
  return (flags & (FLAG_SKIPPED | FLAG_NO_DATA)) === 0;
}

/** Teledisk's flags as the uPD765A status bytes the FDC core reports. */
function statusFor(flags: number): { st1: number; st2: number } {
  let st1 = 0, st2 = 0;
  if (flags & FLAG_CRC_ERROR) { st1 |= 0x20; st2 |= 0x20; }  // DE + DD
  if (flags & FLAG_DELETED) st2 |= 0x40;                     // CM (control mark)
  if (flags & FLAG_NO_DATA) { st1 |= 0x01; st2 |= 0x01; }    // MA + MD
  if (flags & FLAG_NO_ID) st1 |= 0x01;                       // MA
  return { st1, st2 };
}

// ── Parser ──────────────────────────────────────────────────────────────────

/** True when `data` opens with a Teledisk signature. */
export function isTd0(data: Uint8Array): boolean {
  if (data.length < 12) return false;
  const a = String.fromCharCode(data[0], data[1]);
  return a === 'TD' || a === 'td';
}

interface Td0Header {
  compressed: boolean;
  hasComment: boolean;
}

function parseHeader(data: Uint8Array): Td0Header {
  const sig = String.fromCharCode(data[0], data[1]);
  if (sig !== 'TD' && sig !== 'td') throw new Error('Not a Teledisk (.td0) image');

  if (td0Crc(data.subarray(0, 10)) !== (data[10] | (data[11] << 8))) {
    throw new Error('TD0: bad header CRC');
  }

  // A multi-volume set spans several files; we can only mount a whole disc.
  if (data[2] !== 0) throw new Error('TD0: multi-volume images are not supported');

  return {
    compressed: sig === 'td',
    hasComment: (data[7] & 0x80) !== 0,
  };
}

/** Parse a Teledisk image into a DskImage. Throws on a malformed file. */
export function parseTd0(data: Uint8Array): DskImage {
  const head = parseHeader(data);
  const body = head.compressed ? decompressTd0(data.subarray(12)) : data.subarray(12);

  let p = 0;
  if (head.hasComment) {
    if (body.length < 10) throw new Error('TD0: truncated comment block');
    const len = body[2] | (body[3] << 8);
    p = 10 + len;
    if (p > body.length) throw new Error('TD0: truncated comment block');
  }

  // Collect tracks first — the geometry is whatever the records turn out to
  // describe, which is more reliable than the header's side count.
  const found = new Map<string, DskTrack>();
  let maxCyl = -1, maxHead = -1;

  for (;;) {
    if (p >= body.length) throw new Error('TD0: missing end-of-file marker');
    const count = body[p];
    if (count === 0xFF) break;
    if (p + 4 > body.length) throw new Error('TD0: truncated track header');

    const cyl = body[p + 1];
    const side = body[p + 2] & 1;   // high bits are flags, not the head number
    p += 4;

    const sectors: DskSector[] = [];
    const sectorMap = new Map<number, number>();

    for (let s = 0; s < count; s++) {
      if (p + 6 > body.length) throw new Error('TD0: truncated sector header');
      const c = body[p], h = body[p + 1], r = body[p + 2], n = body[p + 3];
      const flags = body[p + 4], crc = body[p + 5];
      p += 6;

      const size = n <= 8 ? 128 << n : 0;
      let { st1, st2 } = statusFor(flags);
      let sectorData: Uint8Array;

      if (hasDataField(flags)) {
        if (p + 3 > body.length) throw new Error('TD0: truncated sector data');
        const blockLen = (body[p] | (body[p + 1] << 8)) - 1;
        const encoding = body[p + 2];
        if (blockLen < 0 || p + 3 + blockLen > body.length) {
          throw new Error('TD0: truncated sector data');
        }
        sectorData = expandSector(body.subarray(p + 3, p + 3 + blockLen), encoding, size);
        p += 3 + blockLen;

        // The stored CRC is the low byte of the CRC over the decoded sector.
        // A mismatch means the dump recorded a bad read (or we mis-decoded),
        // so surface it the way the FDC would rather than failing the mount.
        if ((td0Crc(sectorData) & 0xFF) !== crc) { st1 |= 0x20; st2 |= 0x20; }
      } else {
        sectorData = new Uint8Array(size).fill(FILLER);
      }

      if (!sectorMap.has(r)) sectorMap.set(r, sectors.length);
      sectors.push({ c, h, r, n, st1, st2, data: sectorData });
    }

    found.set(`${cyl}:${side}`, { sectors, sectorMap, gap3: GAP3, filler: FILLER });
    if (cyl > maxCyl) maxCyl = cyl;
    if (side > maxHead) maxHead = side;
  }

  if (maxCyl < 0) throw new Error('TD0: image contains no tracks');

  const numTracks = maxCyl + 1;
  const numSides = Math.max(maxHead + 1, 1);
  const tracks: (DskTrack | null)[][] = [];
  for (let c = 0; c < numTracks; c++) {
    const sides: (DskTrack | null)[] = [];
    for (let h = 0; h < numSides; h++) sides.push(found.get(`${c}:${h}`) ?? null);
    tracks.push(sides);
  }

  const image: DskImage = {
    // Per-sector FDC status makes this an extended image in DSK terms.
    format: 'extended',
    numTracks,
    numSides,
    tracks,
    diskFormat: '',
    protection: '',
  };

  image.diskFormat = detectDiskFormat(image);
  image.protection = detectProtection(image);
  image.flippy = isFlippyDisk(image);
  return image;
}
