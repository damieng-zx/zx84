/**
 * ImageDisk disk images (.imd).
 *
 * Dave Dunfield's ImageDisk archived a floppy as a list of tracks, each with
 * its recording mode (FM or MFM), its sectors in the order they pass the head,
 * and one data record per sector. Much CP/M software survives this way,
 * including every Osborne 1 disk we have.
 *
 * The file is (ImageDisk documentation, section 6):
 *
 *   header   "IMD v.vv: dd/mm/yyyy hh:mm:ss", a free-form comment, then 0x1A
 *   tracks   until the end of the file:
 *     u8 mode          0-2 FM, 3-5 MFM, each at 500, 300 and 250 kbit/s
 *     u8 cylinder
 *     u8 head          bit 0 the head; bit 7 a cylinder map follows, bit 6 a
 *                      head map
 *     u8 sectors
 *     u8 size          128 << size (0-6); 0xFF, a proposed extension, means a
 *                      table of u16 sector sizes follows the maps
 *     numbering map    u8 a sector: the R of its ID
 *     cylinder map     u8 a sector, optional: C, where it is not the cylinder
 *     head map         u8 a sector, optional: H, where it is not the head
 *     data records     u8 type, then its data (see below)
 *
 * A data record's type is 0 for a sector whose data could not be read (nothing
 * follows), or 1 plus: 1 if the sector is one repeated byte, stored once; 2 if
 * it has a deleted-data mark; 4 if it was read with a data error.
 *
 * The transfer rate is not kept: a 5.25" disk reads the same whether it was
 * archived in a 300 or a 360 rpm drive. Writing picks 250 kbit/s, or 500 when
 * the track holds more than a 250 kbit/s track could.
 */

import type { DskImage, DskSector, DskTrack } from './disk-image.ts';
import { detectDiskFormat, detectProtection, isFlippyDisk } from './disk-detect.ts';

/** What a sector whose data could not be read is filled with. */
const FILLER = 0xE5;
const GAP3 = 82;

const EOF_MARK = 0x1A;
const HEAD_CYL_MAP = 0x80;
const HEAD_HEAD_MAP = 0x40;
const SIZE_TABLE = 0xFF;
const MAX_SIZE_CODE = 6;

const REC_COMPRESSED = 1;
const REC_DELETED = 2;
const REC_ERROR = 4;

/** ST1/ST2 bits, as the other parsers set them. */
const ST1_CRC = 0x20, ST2_CRC = 0x20;   // DE + DD: a data CRC error
const ST1_NO_MARK = 0x01, ST2_NO_MARK = 0x01;   // MA + MD: no data address mark
const ST2_DELETED = 0x40;               // CM

/** Unformatted bytes on a 250 kbit/s MFM track at 300 rpm; FM holds half. */
const MFM_TRACK_BYTES = 6250;

/** True when `data` opens with an ImageDisk signature. */
export function isImd(data: Uint8Array): boolean {
  return data.length >= 4 && data[0] === 0x49 && data[1] === 0x4D && data[2] === 0x44 && data[3] === 0x20;
}

/** Parse an ImageDisk image into a DskImage. Throws on a malformed file. */
export function parseImd(data: Uint8Array): DskImage {
  if (!isImd(data)) throw new Error('Not an ImageDisk (.imd) image');
  const eof = data.indexOf(EOF_MARK);
  if (eof < 0) throw new Error('IMD: the comment has no end');

  let p = eof + 1;
  const take = (n: number, what: string): Uint8Array => {
    if (p + n > data.length) throw new Error(`IMD: truncated ${what}`);
    p += n;
    return data.subarray(p - n, p);
  };

  const tracks: (DskTrack | null)[][] = [];
  let numSides = 1;

  while (p < data.length) {
    const [mode, cyl, headByte, count, sizeCode] = take(5, 'track header');
    if (mode > 5) throw new Error(`IMD: unknown recording mode ${mode} on cylinder ${cyl}`);
    if (sizeCode > MAX_SIZE_CODE && sizeCode !== SIZE_TABLE) {
      throw new Error(`IMD: unknown sector size ${sizeCode} on cylinder ${cyl}`);
    }
    const head = headByte & 1;
    const ids = take(count, 'sector map');
    const cyls = headByte & HEAD_CYL_MAP ? take(count, 'cylinder map') : null;
    const heads = headByte & HEAD_HEAD_MAP ? take(count, 'head map') : null;
    const table = sizeCode === SIZE_TABLE ? take(count * 2, 'sector size table') : null;

    const sectors: DskSector[] = [];
    const sectorMap = new Map<number, number>();
    for (let i = 0; i < count; i++) {
      const size = table ? table[i * 2] | (table[i * 2 + 1] << 8) : 128 << sizeCode;
      const sector: DskSector = {
        c: cyls ? cyls[i] : cyl, h: heads ? heads[i] : head, r: ids[i],
        n: sizeCodeOf(size, cyl), st1: 0, st2: 0, data: new Uint8Array(size).fill(FILLER),
      };
      const type = take(1, 'data record')[0];
      if (type > 8) throw new Error(`IMD: unknown data record ${type} on cylinder ${cyl}`);
      if (type === 0) {
        sector.st1 = ST1_NO_MARK;
        sector.st2 = ST2_NO_MARK;
      } else {
        const flags = type - 1;
        if (flags & REC_COMPRESSED) sector.data.fill(take(1, 'sector data')[0]);
        else sector.data.set(take(size, 'sector data'));
        if (flags & REC_DELETED) sector.st2 |= ST2_DELETED;
        if (flags & REC_ERROR) { sector.st1 |= ST1_CRC; sector.st2 |= ST2_CRC; }
      }
      if (!sectorMap.has(sector.r)) sectorMap.set(sector.r, i);
      sectors.push(sector);
    }

    while (tracks.length <= cyl) tracks.push([]);
    tracks[cyl][head] = { sectors, sectorMap, gap3: GAP3, filler: FILLER, encoding: mode < 3 ? 'fm' : 'mfm' };
    numSides = Math.max(numSides, head + 1);
  }
  if (tracks.length === 0) throw new Error('IMD: image contains no tracks');
  for (const sides of tracks) {
    for (let h = 0; h < numSides; h++) sides[h] ??= null;
  }

  const image: DskImage = {
    // Per-sector FDC status makes this an extended image in DSK terms.
    format: 'extended', numTracks: tracks.length, numSides, tracks, diskFormat: '', protection: '',
  };
  image.diskFormat = detectDiskFormat(image);
  image.protection = detectProtection(image);
  image.flippy = isFlippyDisk(image);
  return image;
}

/** N for a sector of `size` bytes, which a size table can get wrong. */
function sizeCodeOf(size: number, cyl: number): number {
  for (let n = 0; n <= MAX_SIZE_CODE; n++) if (128 << n === size) return n;
  throw new Error(`IMD: unknown sector size of ${size} bytes on cylinder ${cyl}`);
}

/**
 * Write a DskImage as ImageDisk. Keeps each track's density, sector order and
 * IDs, deleted-data marks and data errors. A track that mixes sector sizes is
 * written with the size table, which ImageDisk itself does not read.
 */
export function serializeImd(image: DskImage, date = new Date()): Uint8Array {
  const out: number[] = [];
  const two = (n: number): string => String(n).padStart(2, '0');
  const header = `IMD 1.18: ${two(date.getDate())}/${two(date.getMonth() + 1)}/${date.getFullYear()} ` +
    `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}\r\n`;
  for (let i = 0; i < header.length; i++) out.push(header.charCodeAt(i));
  out.push(EOF_MARK);

  image.tracks.forEach((sides, cyl) => sides.forEach((track, head) => {
    if (!track || track.sectors.length === 0) return;
    const { sectors } = track;
    const cylMap = sectors.some(s => s.c !== cyl);
    const headMap = sectors.some(s => s.h !== head);
    const mixed = sectors.some(s => s.data.length !== sectors[0].data.length);

    out.push(
      modeFor(track), cyl, head | (cylMap ? HEAD_CYL_MAP : 0) | (headMap ? HEAD_HEAD_MAP : 0),
      sectors.length, mixed ? SIZE_TABLE : sizeCodeOf(sectors[0].data.length, cyl),
    );
    for (const s of sectors) out.push(s.r);
    if (cylMap) for (const s of sectors) out.push(s.c);
    if (headMap) for (const s of sectors) out.push(s.h);
    if (mixed) for (const s of sectors) out.push(s.data.length & 0xFF, s.data.length >> 8);

    for (const s of sectors) {
      if (s.st2 & ST2_NO_MARK) { out.push(0); continue; }
      const same = s.data.every(b => b === s.data[0]);
      out.push(1 + (same ? REC_COMPRESSED : 0)
        + (s.st2 & ST2_DELETED ? REC_DELETED : 0) + ((s.st1 & ST1_CRC) || (s.st2 & ST2_CRC) ? REC_ERROR : 0));
      if (same) out.push(s.data[0]);
      else for (const b of s.data) out.push(b);
    }
  }));
  return Uint8Array.from(out);
}

/** The mode byte for a track: its density, at 250 kbit/s if the data fits. */
function modeFor(track: DskTrack): number {
  const fm = track.encoding === 'fm';
  const bytes = track.sectors.reduce((sum, s) => sum + s.data.length, 0);
  const fast = bytes > (fm ? MFM_TRACK_BYTES / 2 : MFM_TRACK_BYTES);
  return (fm ? 0 : 3) + (fast ? 0 : 2);
}
