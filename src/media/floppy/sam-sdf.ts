import { crcCcitt } from '@/utils/crc-ccitt.ts';
import type { DskImage, DskTrack } from './disk-image.ts';

// Observed SAM SDF layout. Each side has 80 fixed-size track records, in
// cylinder order. A record starts with the count, then physical-order IDs
// and payloads. Only the two zero prefix bytes and zero padding are known.
const TRACK = 6144;
const CYLINDERS = 80;
export const SAM_SDF_BYTES = 2 * CYLINDERS * TRACK;

function idCrc(c: number, h: number, r: number, n: number) {
  return crcCcitt([0xa1, 0xa1, 0xa1, 0xfe, c, h, r, n]);
}

export function parseSamSdf(bytes: Uint8Array): DskImage {
  if (bytes.length !== SAM_SDF_BYTES) throw new Error('Invalid SAM SDF length');
  const tracks: DskTrack[][] = Array.from({ length: CYLINDERS }, () => []);
  for (let h = 0; h < 2; h++) {
    for (let c = 0; c < CYLINDERS; c++) {
      const base = (h * CYLINDERS + c) * TRACK;
      const end = base + TRACK;
      const count = bytes[base];
      if (!count || count > 11) throw new Error('Unsupported SAM SDF sector count');
      const track: DskTrack = { sectors: [], sectorMap: new Map(), encoding: 'mfm', gap3: 42, filler: 0xe5 };
      let p = base + 1;
      for (let i = 0; i < count; i++) {
        if (p + 8 > end || bytes[p] || bytes[p + 1]) throw new Error('Unsupported SAM SDF sector header');
        const r = bytes[p + 4], n = bytes[p + 5];
        if (bytes[p + 2] !== c || bytes[p + 3] !== h || track.sectorMap.has(r) ||
            (n !== 2 && n !== 3) || idCrc(c, h, r, n) !== (bytes[p + 6] << 8 | bytes[p + 7])) {
          throw new Error('Invalid or unsupported SAM SDF sector ID');
        }
        p += 8;
        const size = 128 << n;
        if (p + size > end) throw new Error('SAM SDF sector exceeds track');
        track.sectorMap.set(r, i);
        track.sectors.push({ c, h, r, n, st1: 0, st2: 0, data: new Uint8Array(bytes.subarray(p, p + size)) });
        p += size;
      }
      if (bytes.subarray(p, end).some(b => b !== 0)) throw new Error('Unsupported SAM SDF track padding');
      tracks[c].push(track);
    }
  }
  return { format: 'extended', numTracks: CYLINDERS, numSides: 2, tracks, diskFormat: 'SAM Coupé SDF', protection: '' };
}

/** Fall back to extended DSK when edits cannot be expressed in this SDF subset. */
export function serializeSamSdf(image: DskImage): Uint8Array | null {
  if (image.numTracks !== CYLINDERS || image.numSides !== 2) return null;
  const bytes = new Uint8Array(SAM_SDF_BYTES);
  for (let h = 0; h < 2; h++) {
    for (let c = 0; c < CYLINDERS; c++) {
      const track = image.tracks[c]?.[h];
      if (!track?.sectors.length || track.encoding === 'fm') return null;
      const base = (h * CYLINDERS + c) * TRACK;
      bytes[base] = track.sectors.length;
      let p = base + 1;
      for (const [i, s] of track.sectors.entries()) {
        const { r, n, data } = s;
        if (s.c !== c || s.h !== h || track.sectorMap.get(r) !== i || s.st1 || s.st2 || s.copies ||
            (n !== 2 && n !== 3) || data.length !== (128 << n) || p + 8 + data.length > base + TRACK) return null;
        const crc = idCrc(c, h, r, n);
        bytes.set([0, 0, c, h, r, n, crc >> 8, crc & 255], p);
        bytes.set(data, p + 8);
        p += 8 + data.length;
      }
    }
  }
  return bytes;
}
