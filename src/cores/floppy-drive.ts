/**
 * Floppy drive mechanics and the physical layout of a track, for controllers
 * that run on emulated time rather than finishing every command at once.
 *
 * A drive mechanism is commodity hardware in the same sense as the chips here:
 * the Hitachi/Matsushita 3" CF2 went into the +3, the CPC and the PCW, and the
 * same 720K 3.5" units were fitted to all of them. This module knows nothing
 * about any controller. It answers two questions:
 *
 *   - how fast the mechanism is (rotation, data rate, step, settle, spin-up);
 *   - where each sector's ID and data fields sit on a track, as a byte offset
 *     from the index hole, so a controller can tell when a field passes the
 *     head.
 *
 * Positions are in "track bytes": one byte cell at the drive's data rate. At
 * 300 rpm and 250 kbit/s MFM a revolution is 200 ms and 6,250 bytes long.
 */

import type { DskImage, DskTrack, HfeSectorLayout } from '@/media/floppy/disk-image.ts';

/** How one drive mechanism behaves. All times in milliseconds. */
export interface DriveMechanics {
  /** Short name for logs and the profiler. */
  readonly name: string;
  readonly rpm: number;
  /** Cylinders the head can reach. */
  readonly tracks: number;
  /** The drive's rated track-to-track step time. A controller asking for
   *  faster steps than this outruns the mechanism. */
  readonly minStepMs: number;
  /** After the last step, how long before the head has settled enough to read. */
  readonly settleMs: number;
  /** From motor on until the disc is at speed and can be read. */
  readonly spinUpMs: number;
}

/**
 * The 3" CF2 single-sided 40-track drive of the +3/+2A, CPC 464/6128 and
 * PCW 8256. The +3 ROM and AMSDOS both step it at 12 ms and allow 15 ms
 * settle, which is taken here as the drive's rating. The spin-up figure is an
 * estimate: both firmwares wait about a second before the first access, so it
 * only shows in software that waits less.
 */
export const CF2_40: DriveMechanics = {
  name: '3" CF2 40-track', rpm: 300, tracks: 42, minStepMs: 12, settleMs: 15, spinUpMs: 400,
};

/** The 3" CF2DD 80-track double-sided drive of the PCW 8512 (B:) and 9512. */
export const CF2DD_80: DriveMechanics = {
  name: '3" CF2DD 80-track', rpm: 300, tracks: 82, minStepMs: 6, settleMs: 15, spinUpMs: 400,
};

/** A 720K 3.5" DD drive (PCW 9256, and the usual +3/CPC B: add-on). */
export const DD35_80: DriveMechanics = {
  name: '3.5" DD 80-track', rpm: 300, tracks: 82, minStepMs: 3, settleMs: 15, spinUpMs: 300,
};

/** Microseconds per byte cell: MFM (double density) at 250 kbit/s. */
export const MFM_BYTE_US = 32;
/** Microseconds per byte cell: FM (single density) at 125 kbit/s. */
export const FM_BYTE_US = 64;

/** Byte cells in one revolution at 300 rpm (200 ms / 32 µs). */
export const MFM_TRACK_BYTES = 6250;

/**
 * Where one sector's fields sit, as byte offsets from the index hole.
 * `idam` is the start of the ID address mark (the controller must see it
 * begin to recognise the ID), `data` the first data byte, `end` the byte after
 * the data CRC.
 */
export interface SectorSlot {
  readonly idam: number;
  readonly idEnd: number;
  readonly data: number;
  readonly end: number;
}

/** A track's sector positions, parallel to `track.sectors`. */
export interface TrackLayout {
  /** Byte cells in a revolution for this track's density. */
  readonly bytes: number;
  readonly slots: readonly SectorSlot[];
}

// IBM System 34 (MFM) field sizes, in bytes.
const GAP4A = 80, SYNC = 12, IAM = 4, GAP1 = 50;
const IDAM = 4, ID_FIELD = 4, CRC = 2, GAP2 = 22, DAM = 4;
/** Index to the first sector's sync. */
const PREAMBLE = GAP4A + SYNC + IAM + GAP1;   // 146
/** Sync to first data byte within one sector: sync + IDAM + ID + CRC + gap 2 + sync + DAM. */
const ID_TO_DATA = SYNC + IDAM + ID_FIELD + CRC + GAP2 + SYNC + DAM;   // 60

/** Byte offset from the index hole to the first sector's sync field. */
export const TRACK_PREAMBLE = PREAMBLE;

/** Bytes one formatted sector occupies on the track, its trailing gap 3 included. */
export function sectorSpan(n: number, gap: number): number {
  return ID_TO_DATA + dataLen(n) + CRC + gap;
}

/**
 * The standard format gap for a sector size code, used when a track records no
 * plausible gap of its own. These are the values the +3 ROM and AMSDOS format
 * with (0x52 for 512-byte sectors).
 */
export function standardFormatGap(n: number): number {
  switch (n & 7) {
    case 0: return 0x1B;
    case 1: return 0x2A;
    case 2: return 0x52;
    case 3: return 0x74;
    default: return 0x50;
  }
}

/** Data field length for a size code: 128 << N, N taken mod 8. */
function dataLen(n: number): number { return 128 << (n & 7); }

/**
 * Lay a track out the way a uPD765A FORMAT TRACK writes it: gap 4a, sync and
 * index mark, gap 1, then each sector's ID field, gap 2, data field and gap 3,
 * in the order the sectors are listed (which is their physical order).
 *
 * The gap between sectors is the track's own `gap3` when that is plausible for
 * the sector size (DSK dumpers disagree: the +3 ROM formats with 0x52, the
 * TOSEC images record 0x4E), otherwise the standard format gap. A track whose
 * fields will not fit in a revolution — protection tracks with oversized or
 * too many sectors — has its gaps shrunk, and if even gapless fields will not
 * fit, every position is scaled down to the revolution. That keeps sectors in
 * order and evenly spread, which is all a protection track can promise.
 */
export function standardLayout(track: DskTrack, trackBytes = MFM_TRACK_BYTES): TrackLayout {
  const sectors = track.sectors;
  const count = sectors.length;
  if (count === 0) return { bytes: trackBytes, slots: [] };
  let gap = track.gap3;
  const n0 = sectors[0].n;
  if (!(gap >= 1 && gap <= 0xFF)) gap = standardFormatGap(n0);

  let fields = 0;
  for (const s of sectors) fields += SYNC + IDAM + ID_FIELD + CRC + GAP2 + SYNC + DAM + dataLen(s.n) + CRC;
  const room = trackBytes - PREAMBLE;
  // Shrink the inter-sector gap until the fields fit.
  if (fields + gap * count > room) gap = Math.max(0, Math.floor((room - fields) / count));
  const total = PREAMBLE + fields + gap * count;
  const scale = total > trackBytes ? trackBytes / total : 1;

  const slots: SectorSlot[] = [];
  let pos = PREAMBLE;
  for (const s of sectors) {
    const idam = pos + SYNC;
    const data = pos + ID_TO_DATA;
    const end = data + dataLen(s.n) + CRC;
    slots.push({
      idam: idam * scale,
      idEnd: (idam + IDAM + ID_FIELD + CRC) * scale,
      data: data * scale,
      end: end * scale,
    });
    pos = end + gap;
  }
  return { bytes: trackBytes, slots };
}

/**
 * Lay a track out from a retained bitstream (HFE, or SCP flux decoded through
 * it): the data fields sit where the stream puts them, and the ID fields are
 * placed the standard distance before. Positions are rescaled from the
 * stream's own length to the revolution, so a slightly fast or slow capture
 * still spans exactly one turn.
 */
export function bitstreamLayout(
  track: DskTrack, fields: readonly HfeSectorLayout[], cells: number, trackBytes = MFM_TRACK_BYTES,
): TrackLayout {
  const sectors = track.sectors;
  if (fields.length !== sectors.length || cells <= 0) return standardLayout(track, trackBytes);
  // MFM: 16 cells per byte (clock + data). An FM field records how many cells
  // make one of its clock-or-data windows; 16 × that per byte.
  const slots: SectorSlot[] = [];
  for (let i = 0; i < sectors.length; i++) {
    const f = fields[i];
    const cellsPerByte = f.fm ? 16 * f.fm : 16;
    const streamBytes = cells / cellsPerByte;
    const scale = trackBytes / streamBytes;
    const data = (f.dataBit / cellsPerByte) * scale;
    const idEnd = data - (GAP2 + SYNC + DAM) * scale;
    const idam = idEnd - (IDAM + ID_FIELD + CRC) * scale;
    const end = data + (f.len + CRC) * scale;
    slots.push({ idam: wrap(idam, trackBytes), idEnd: wrap(idEnd, trackBytes), data: wrap(data, trackBytes), end });
  }
  return { bytes: trackBytes, slots };
}

function wrap(pos: number, bytes: number): number {
  return ((pos % bytes) + bytes) % bytes;
}

const layoutCache = new WeakMap<DskTrack, TrackLayout>();

/**
 * The layout of a track, cached against the track object. A FORMAT TRACK
 * replaces the track object, so a cached layout never outlives the fields it
 * describes. `cyl`/`side` locate the track in a bitstream-backed image.
 */
export function trackLayout(disk: DskImage | null, track: DskTrack, cyl: number, side: number): TrackLayout {
  let layout = layoutCache.get(track);
  if (layout) return layout;
  const bytes = track.encoding === 'fm' ? MFM_TRACK_BYTES / 2 : MFM_TRACK_BYTES;
  const fields = disk?.bitstream?.layout[cyl]?.[side];
  const stream = disk?.bitstream?.cells[cyl]?.[side];
  layout = fields && stream ? bitstreamLayout(track, fields, stream.length * 8, bytes) : standardLayout(track, bytes);
  layoutCache.set(track, layout);
  return layout;
}
