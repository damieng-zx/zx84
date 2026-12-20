import { hasRegularLayout, sniffDiskContainer } from './disk-detect.ts';
import type { DskImage } from './disk-image.ts';
import { parseDSK, serializeDSK } from './dsk.ts';
import { parseMgt, serializeMgt } from './mgt-image.ts';

const SIZE = 80 * 2 * 10 * 512;
const SAD = new TextEncoder().encode("Aley's disk backup");
const GEOMETRY = [2, 80, 10, 8]; // sides, cylinders, sectors, 64-byte units

// A raw .dsk uses the same ordering as MGT. Preserve the container even when
// the host carries the image across a model switch without the source bytes.
type Format = 'mgt' | 'raw-dsk' | 'sad' | 'dsk';
const formats = new WeakMap<DskImage, Format>();

/** Preserve the source container independently of the drive's display name. */
export function samDiskFormat(image: DskImage): Format {
  return formats.get(image) ?? 'dsk';
}

export function restoreSamDiskFormat(image: DskImage, format: string): void {
  if (format !== 'mgt' && format !== 'raw-dsk' && format !== 'sad' && format !== 'dsk') {
    throw new Error('Invalid SAM disk format');
  }
  formats.set(image, format);
}

export function parseSamDisk(data: Uint8Array, name: string): DskImage {
  const container = sniffDiskContainer(data);
  if (container === 'cpc-dsk') {
    const image = parseDSK(data, { strict: true });
    formats.set(image, 'dsk');
    return image;
  }
  if (container) throw new Error('Unsupported disk container: ' + container);

  const sad = SAD.every((b, i) => data[i] === b);
  if (sad) {
    if (data.length !== SIZE + 22 || GEOMETRY.some((v, i) => data[18 + i] !== v)) {
      throw new Error('Expected a complete 800 KiB SAD disk with 512-byte sectors');
    }
  } else if (/\.sad$/i.test(name)) {
    throw new Error('Missing SAD header');
  } else if (data.length !== SIZE || !/\.(mgt|dsk)$/i.test(name)) {
    throw new Error('Expected an 800 KiB MGT or raw DSK disk');
  }

  // The existing IMG codec stores one whole side before the other, as in SAD.
  const image = parseMgt(sad ? data.subarray(22) : data, sad ? 'img' : 'mgt')!;
  image.diskFormat = 'SAM Coupé 800K';
  formats.set(image, sad ? 'sad' : /\.dsk$/i.test(name) ? 'raw-dsk' : 'mgt');
  return image;
}

function rawCompatible(image: DskImage): boolean {
  return image.numTracks === 80 && image.numSides === 2
    && image.tracks.every(sides => sides.length === 2 && sides.every((track, h) =>
      track?.sectors.length === 10 && track.sectors.every(s => s.h === h)))
    && hasRegularLayout(image, { sectors: 10, firstId: 1, size: 512, encoding: 'mfm' });
}

export function saveSamDisk(image: DskImage, stem: string): { name: string; data: Uint8Array } {
  const format = samDiskFormat(image);
  // Raw dumps cannot carry a deleted mark, weak copies or a different layout.
  if (format === 'dsk' || !rawCompatible(image)) {
    return { data: serializeDSK(image), name: stem + '.dsk' };
  }
  if (format === 'sad') {
    const data = new Uint8Array(SIZE + 22);
    data.set(SAD);
    data.set(GEOMETRY, 18);
    data.set(serializeMgt(image, 'img'), 22);
    return { data, name: stem + '.sad' };
  }
  return { data: serializeMgt(image, 'mgt'), name: stem + (format === 'mgt' ? '.mgt' : '.dsk') };
}
