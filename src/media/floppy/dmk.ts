/**
 * DMK disk images (David Keil's TRS-80 emulator format): the raw bytes of each
 * track, so it keeps what JV1/JV3 cannot (odd IDs, CRC errors, mixed density,
 * copy protection). Layout, after the description on Keil's technical page:
 *
 *   header  0      0xFF = write protected
 *           1      tracks
 *           2-3    track length, little-endian, including the 128-byte
 *                  IDAM table (0x0CC0 SD 5¼", 0x1900 DD 5¼", up to 0x2940)
 *           4      options: bit 4 single-sided, bit 6 single-density-only
 *                  image, bit 7 ignore density
 *           0C-0F  zero (0x12345678 marks a real-drive spec file)
 *   tracks  track 0 side 0, track 0 side 1, track 1 side 0, … each one track
 *           length long: 64 little-endian IDAM pointers (offset of the ID
 *           field's FE byte from the track start, table included; bit 15 set
 *           for a double-density ID; 0 ends the list), then the raw bytes.
 *
 * Unless option bit 6 or 7 is set, every single-density byte is stored twice
 * so both densities share one time base; reading takes every other byte.
 *
 * This decodes each track into sectors for the FDC cores (DskImage). The raw
 * track is not kept: a write goes to the decoded sector, and the disk saves as
 * JV3 (trs80-jv.ts).
 */

import { setSectorDam, type DskImage, type DskSector, type DskTrack } from './disk-image.ts';
import { trackEncoding } from './trs80-jv.ts';

const HEADER = 16;
const IDAM_TABLE = 0x80;
const MAX_IDAMS = 64;

/** CRC-16/CCITT (initial 0xFFFF), the FM/MFM field CRC. */
function crc16(bytes: readonly number[]): number {
  let crc = 0xFFFF;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
  }
  return crc;
}

/** Bytes an ID field may sit before its data address mark: the standard gap 2
 *  (11 FM bytes + 6 sync, 22 MFM + 12 sync + 3 A1) with room to spare. */
const DAM_WINDOW_FM = 30;
const DAM_WINDOW_MFM = 43;

export interface DmkParsed { image: DskImage; writeProtected: boolean }

export function parseDmk(data: Uint8Array): DmkParsed | null {
  if (data.length < HEADER) return null;
  const tracksDeclared = data[1];
  const trackLen = data[2] | (data[3] << 8);
  const options = data[4];
  if (tracksDeclared === 0 || trackLen <= IDAM_TABLE) return null;
  const sides = (options & 0x10) ? 1 : 2;
  const singleBytes = (options & 0xC0) !== 0;

  const tracks: (DskTrack | null)[][] = [];
  let numTracks = 0, numSides = 1;
  for (let t = 0; t < tracksDeclared; t++) {
    const sideTracks: (DskTrack | null)[] = [];
    for (let h = 0; h < sides; h++) {
      const base = HEADER + (t * sides + h) * trackLen;
      if (base + IDAM_TABLE > data.length) { sideTracks.push(null); continue; }
      const end = Math.min(base + trackLen, data.length);
      const track = decodeTrack(data, base, end, singleBytes);
      sideTracks.push(track);
      if (track) {
        numTracks = t + 1;
        if (track.sectors.length > 0) numSides = Math.max(numSides, h + 1);
      }
    }
    tracks.push(sideTracks);
  }
  // Drop a second side that never holds a sector (a double-sided image of a
  // single-sided disk).
  if (numSides === 1) for (const side of tracks) side.length = 1;
  tracks.length = Math.max(numTracks, tracksDeclared);
  return {
    image: {
      format: 'extended', numTracks: tracks.length, numSides, tracks,
      diskFormat: 'TRS-80 DMK', protection: '',
    },
    writeProtected: data[0] === 0xFF,
  };
}

function decodeTrack(data: Uint8Array, base: number, end: number, singleBytes: boolean): DskTrack {
  const sectors: DskSector[] = [];
  const dd: boolean[] = [];
  for (let i = 0; i < MAX_IDAMS; i++) {
    const ptr = data[base + i * 2] | (data[base + i * 2 + 1] << 8);
    if (ptr === 0) break;
    const mfm = (ptr & 0x8000) !== 0;
    const step = mfm || singleBytes ? 1 : 2;
    const start = base + (ptr & 0x3FFF);
    /** The k-th byte of the field that starts at the ID mark. */
    const at = (k: number): number => {
      const p = start + k * step;
      return p < end ? data[p] : 0;
    };
    if (at(0) !== 0xFE) continue;
    const id = [at(1), at(2), at(3), at(4)];
    const idCrc = (at(5) << 8) | at(6);
    const idOk = crc16([...(mfm ? [0xA1, 0xA1, 0xA1] : []), 0xFE, ...id]) === idCrc;
    // The data address mark: F8-FB in FM, FB or F8 after the A1 syncs in MFM.
    const window = mfm ? DAM_WINDOW_MFM : DAM_WINDOW_FM;
    let damAt = -1;
    for (let k = 7; k < 7 + window; k++) {
      const b = at(k);
      if (mfm ? (b === 0xFB || b === 0xF8) && at(k - 1) === 0xA1 : b >= 0xF8 && b <= 0xFB) { damAt = k; break; }
    }
    const [c, h, r, n] = id;
    const size = 128 << (n & 3);
    const sec: DskSector = { c, h, r, n: n & 3, st1: 0, st2: 0, data: new Uint8Array(size) };
    if (!idOk) {
      // An ID field CRC error (DSK convention: ST1 DE without ST2 DD).
      sec.st1 |= 0x20;
    } else if (damAt < 0) {
      // No data field: ST1 MA (missing address mark), ST2 MD.
      sec.st1 |= 0x01;
      sec.st2 |= 0x01;
    } else {
      const mark = at(damAt);
      for (let k = 0; k < size; k++) sec.data[k] = at(damAt + 1 + k);
      const dataCrc = (at(damAt + 1 + size) << 8) | at(damAt + 2 + size);
      const want = crc16([...(mfm ? [0xA1, 0xA1, 0xA1] : []), mark, ...sec.data]);
      setSectorDam(sec, mark);
      if (want !== dataCrc) { sec.st1 |= 0x20; sec.st2 |= 0x20; }
    }
    sectors.push(sec);
    dd.push(mfm);
  }
  const sectorMap = new Map<number, number>();
  sectors.forEach((s, i) => { if (!sectorMap.has(s.r)) sectorMap.set(s.r, i); });
  const encoding = trackEncoding(dd);
  return { sectors, sectorMap, gap3: encoding === 'mfm' ? 0x18 : 0x0C, filler: 0xE5, encoding };
}
