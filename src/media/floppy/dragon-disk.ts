/** DragonDOS single-sided 40-track disk. The allocation bitmap on
 * track 20 has one bit per sector, low bit first. A set bit means free.
 * Track 16 carries a second copy of the directory. See Dragon User,
 * "The Dragon DOS directory" and the DragonDOS manual. */
import { parseVdk } from './coco-disk.ts';
import type { DskImage } from './disk-image.ts';

export function formattedDragonDisk(): DskImage {
  const bytes = new Uint8Array(12 + 40 * 18 * 256);
  bytes.set([0x64, 0x6B, 12, 0, 0x10, 0x10, 0, 0, 40, 1, 0, 0]);
  const directory = bytes.subarray(12 + 20 * 18 * 256, 12 + 21 * 18 * 256);
  for (let lsn = 0; lsn < 40 * 18; lsn++) {
    const track = Math.floor(lsn / 18);
    if (track !== 16 && track !== 20) directory[lsn >> 3] |= 1 << (lsn & 7);
  }
  directory.set([40, 18, 255 - 40, 255 - 18], 252);
  // Ten 25-byte entries per sector. Free, end-of-directory, protected.
  for (let sector = 2; sector < 18; sector++) {
    for (let i = 0; i < 10; i++) directory[sector * 256 + i * 25] = 0x89;
  }
  bytes.set(directory, 12 + 16 * 18 * 256);
  const disk = parseVdk(bytes);
  if (typeof disk === 'string') throw new Error(disk);
  return disk;
}
