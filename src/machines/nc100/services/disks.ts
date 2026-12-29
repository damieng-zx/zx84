/**
 * NcDiskService — the NC200's 3.5" drive on its µPD765A.
 *
 * Its disks are the PC's 720K ones, so one of those saves as a plain sector dump
 * (`.img`) that a PC can use. The firmware also makes "program disks", with their
 * sectors numbered from 2 so that nothing else reads them; a dump would lose the
 * numbers, so those, and any other layout, save as DSK.
 */

import { baseName, saveHfeOr } from '@/machines/shared/disk-save.ts';
import type { DiskService, DriveDescriptor, DriveMedia } from '@/machines/machine.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { hasRegularLayout } from '@/media/floppy/disk-detect.ts';
import { serializeDSK } from '@/media/floppy/dsk.ts';
import { serializeFatImage } from '@/media/floppy/fat-image.ts';
import { readDskImage, writeDskImage } from '@/media/floppy/disk-state.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { Nc100Machine } from '../nc100-machine.ts';

/** Every track of a PC 720K disk is there and holds its nine sectors. */
function isPlainDisk(image: DskImage): boolean {
  return hasRegularLayout(image, { sectors: 9, firstId: 1, size: 512, encoding: 'mfm' })
    && image.tracks.every(sides => sides.every(track => track !== null && track.sectors.length > 0));
}

export class NcDiskService implements DiskService {
  private name = '';

  constructor(private readonly m: Nc100Machine) {}

  get drives(): readonly DriveDescriptor[] {
    const { fdc } = this.m;
    return [{
      id: 'a',
      label: 'A:',
      loaded: fdc.getDiskImage(0) !== null,
      mediaName: this.name,
      writeProtected: fdc.writeProtect[0],
      side: 0,
      motorOn: fdc.motorOn,
    }];
  }

  insert(id: string, media: DriveMedia, name: string): void {
    if (id !== 'a') throw new Error('that drive is not fitted');
    this.m.fdc.insertDisk(media as DskImage, 0);
    this.name = name;
  }

  eject(id: string): void {
    if (id !== 'a') return;
    this.m.fdc.ejectDisk(0);
    this.name = '';
  }

  save(id: string): { data: Uint8Array; name: string } | null {
    const image = this.image(id);
    if (!image) return null;
    const plain = isPlainDisk(image);
    const out = saveHfeOr(image, baseName(this.name), plain ? '.img' : '.dsk', plain ? serializeFatImage : serializeDSK);
    this.m.fdc.clearDirty(0);
    return out;
  }

  setWriteProtect(id: string, on: boolean): void {
    if (id === 'a') this.m.fdc.writeProtect[0] = on;
  }

  image(id: string): DskImage | null { return id === 'a' ? this.m.fdc.getDiskImage(0) : null; }

  // ── Snapshot state ─────────────────────────────────────────────────────

  saveState(w: StateWriter): void {
    const image = this.m.fdc.getDiskImage(0);
    w.bool(image !== null);
    if (image) {
      w.str(this.name);
      writeDskImage(w, image);
    }
  }

  loadState(r: StateReader): void {
    if (!r.bool()) {
      this.eject('a');
      return;
    }
    const name = r.str();
    this.insert('a', readDskImage(r), name);
  }
}
