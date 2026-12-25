import { hasRegularLayout, sniffDiskContainer } from './disk-detect.ts';
import type { DskImage } from './disk-image.ts';
import { parseDSK, serializeDSK } from './dsk.ts';
import { parseMgtGeometry, serializeMgt } from './mgt-image.ts';
import { parseSamSdf, serializeSamSdf } from './sam-sdf.ts';
import { parseTd0 } from './td0.ts';

const RAW_800K = 80 * 2 * 10 * 512;
const RAW_720K = 80 * 2 * 9 * 512;
export const MAX_SAM_RAW_BYTES = 22 + 84 * 2 * 10 * 512;
const SAD = new TextEncoder().encode("Aley's disk backup");
const BOOT = new TextEncoder().encode('BOOT');

function validLayout(tracks: number, spt: number): boolean {
  return (tracks === 80 && spt === 9) || (tracks >= 80 && tracks <= 84 && spt === 10);
}

// A raw .dsk uses the same ordering as MGT. Preserve the container even when
// the host carries the image across a model switch without the source bytes.
const SAM_FORMATS = ['mgt', 'raw-dsk', 'sad', 'sdf', 'td0', 'dsk'] as const;
type Format = typeof SAM_FORMATS[number];
const formats = new WeakMap<DskImage, Format>();

/** Preserve the source container independently of the drive's display name. */
export function samDiskFormat(image: DskImage): Format {
  return formats.get(image) ?? 'dsk';
}

export function restoreSamDiskFormat(image: DskImage, format: string): void {
  const known = SAM_FORMATS.find(f => f === format);
  if (!known) throw new Error('Invalid SAM disk format');
  formats.set(image, known);
}

export function parseSamDisk(data: Uint8Array, name: string): DskImage {
  const container = sniffDiskContainer(data);
  if (container === 'cpc-dsk') {
    const image = parseDSK(data, { strict: true });
    formats.set(image, 'dsk');
    return image;
  }
  if (container === 'td0') {
    const image = parseTd0(data);
    // Teledisk is import-only. Require a layout the extended DSK writer
    // can preserve in its track size table and sector headers.
    if (image.numTracks > 84) throw new Error('Unsupported SAM Teledisk geometry');
    for (const track of image.tracks.flat()) {
      if (!track) continue;
      const payload = track.sectors.reduce((sum, s) => sum + s.data.length, 0);
      if (track.sectors.length > 29 || payload > 254 * 256 || track.sectors.some(s => !s.data.length)) {
        throw new Error('Teledisk track cannot be exported as extended DSK');
      }
    }
    formats.set(image, 'td0');
    return image;
  }
  if (container) throw new Error('Unsupported disk container: ' + container);

  if (/\.sdf$/i.test(name)) {
    const image = parseSamSdf(data);
    formats.set(image, 'sdf');
    return image;
  }
  const sad = SAD.every((b, i) => data[i] === b);
  const tracks = sad ? data[19] : 80;
  const spt = sad ? data[20] : data.length === RAW_720K ? 9 : 10;
  if (sad) {
    if (data[18] !== 2 || data[21] !== 8 || !validLayout(tracks, spt)
        || data.length !== 22 + tracks * 2 * spt * 512) {
      throw new Error('Invalid SAD geometry or payload length');
    }
  } else if (/\.sad$/i.test(name)) {
    // Some raw dumps have a SAD suffix. The SAM boot marker at C4/H0/S1
    // distinguishes the interleaved dump from a headerless side-major image.
    const p = 40960 + 256;
    // Collection images use upper or lower case, sometimes with bit 7 on T.
    if (data.length !== RAW_800K || !BOOT.every((b, i) => (data[p + i] & (i === 3 ? 0x5f : 0xdf)) === b)) {
      throw new Error('Missing SAD header');
    }
  } else if ((data.length !== RAW_800K && data.length !== RAW_720K) || !/\.(mgt|dsk)$/i.test(name)) {
    throw new Error('Expected a 720 or 800 KiB MGT or raw DSK disk');
  }

  const image = parseMgtGeometry(sad ? data.subarray(22) : data, sad ? 'img' : 'mgt', { tracks, sides: 2, spt });
  image.diskFormat = 'SAM Coupé ' + (tracks * spt) + 'K';
  formats.set(image, sad ? 'sad' : /\.mgt$/i.test(name) ? 'mgt' : 'raw-dsk');
  return image;
}

function rawCompatible(image: DskImage, sectors: number): boolean {
  return validLayout(image.numTracks, sectors) && image.numSides === 2 && image.tracks.length === image.numTracks
    && image.tracks.every(sides => sides.length === 2 && sides.every((track, h) =>
      track?.sectors.length === sectors && track.sectors.every(s => s.h === h)))
    && hasRegularLayout(image, { sectors, firstId: 1, size: 512, encoding: 'mfm' });
}

export function saveSamDisk(image: DskImage, stem: string): { name: string; data: Uint8Array } {
  const format = samDiskFormat(image);
  if (format === 'sdf') {
    const data = serializeSamSdf(image);
    if (data) return { data, name: stem + '.sdf' };
  }
  // Raw dumps cannot carry a deleted mark, weak copies or a different layout.
  const sectors = image.tracks[0]?.[0]?.sectors.length ?? 0;
  const raw = format === 'sad' || ((format === 'mgt' || format === 'raw-dsk') && image.numTracks === 80);
  if (!raw || !rawCompatible(image, sectors)) {
    return { data: serializeDSK(image), name: stem + '.dsk' };
  }
  if (format === 'sad') {
    const data = new Uint8Array(image.numTracks * 2 * sectors * 512 + 22);
    data.set(SAD);
    data.set([2, image.numTracks, sectors, 8], 18);
    data.set(serializeMgt(image, 'img'), 22);
    return { data, name: stem + '.sad' };
  }
  return { data: serializeMgt(image, 'mgt'), name: stem + (format === 'mgt' ? '.mgt' : '.dsk') };
}
