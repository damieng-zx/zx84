import type { DskImage } from '@/media/floppy/disk-image.ts';
import { encodeHFE, parseFloppyImage, serializeHFE } from '@/media/floppy/hfe.ts';
import { sniffDiskContainer } from '@/media/floppy/disk-detect.ts';
import { hasTiVolume, isTiSingleDensity, parseTiDisk, serializeTiDisk } from '@/media/floppy/ti-disk.ts';
import { baseName } from '@/machines/shared/disk-save.ts';
import { WdDiskService } from '@/machines/shared/wd-disk-service.ts';
import type { Ti99Machine } from '../ti99-machine.ts';

export const TI99_DRIVE_LABELS = ['DSK1', 'DSK2', 'DSK3'] as const;

/** Read a disk image for the TI's drives, or say why not. */
export function readTi99Disk(data: Uint8Array): DskImage | string {
  let disk: DskImage | string;
  try {
    disk = !hasTiVolume(data) && sniffDiskContainer(data) ? parseFloppyImage(data) : parseTiDisk(data);
  } catch (e) {
    return (e as Error).message;
  }
  if (typeof disk === 'string' || disk.tracks.length === 0 || isTiSingleDensity(disk)) return disk;
  return 'it is a double-density disk, which TI’s controller cannot read';
}

/** The three drives on TI's disk controller card. */
export class Ti99DiskService extends WdDiskService {
  constructor(m: Ti99Machine) { super(m, m.disk, TI99_DRIVE_LABELS); }

  /** A sector dump, or for a disk one cannot hold, its tracks as HFE. */
  save(id: string): { data: Uint8Array; name: string } | null {
    const disk = this.image(id);
    if (!disk) return null;
    const unit = WdDiskService.unitOf(id);
    const stem = baseName(this.names.get(unit) ?? '', `ti99-${TI99_DRIVE_LABELS[unit].toLowerCase()}`);
    const dump = disk.bitstream ? null : serializeTiDisk(disk);
    this.controller.fdc.clearDirty(unit);
    if (dump) return { data: dump, name: `${stem}.dsk` };
    return { data: disk.bitstream ? serializeHFE(disk) : encodeHFE(disk), name: `${stem}.hfe` };
  }
}
