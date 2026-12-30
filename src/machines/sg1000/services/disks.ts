/**
 * SC-3000 DiskService: the SF-7000's one drive. With no SF-7000 there are no
 * drives, and the Drives pane hides itself.
 */

import type { DiskService, DriveDescriptor, DriveMedia } from '@/machines/machine.ts';
import { baseName, saveHfeOr } from '@/machines/shared/disk-save.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { readDskImage, writeDskImage } from '@/media/floppy/disk-state.ts';
import { serializeDSK } from '@/media/floppy/dsk.ts';
import { isSf7Image, serializeSf7 } from '@/media/floppy/sf7-disk.ts';
import type { Sf7000 } from '../sf7000.ts';

export class Sf7000DiskService implements DiskService {
  private name = '';

  constructor(private readonly unit: Sf7000) {}

  get drives(): readonly DriveDescriptor[] {
    const { fdc, fitted, motorOn } = this.unit;
    if (!fitted) return [];
    return [{
      id: 'a', label: 'A:', loaded: fdc.getDiskImage(0) !== null, mediaName: this.name,
      writeProtected: fdc.writeProtect[0], motorOn,
    }];
  }

  insert(id: string, media: DriveMedia, name: string): void {
    if (id !== 'a' || !this.unit.fitted) throw new Error('that drive is not fitted');
    this.unit.fdc.insertDisk(media as DskImage, 0);
    this.name = name;
  }

  eject(id: string): void {
    if (id !== 'a') return;
    this.unit.fdc.ejectDisk(0);
    this.name = '';
  }

  /** As `.sf7`, or in a container where the disk has more to it than that. */
  save(id: string): { data: Uint8Array; name: string } | null {
    const image = id === 'a' ? this.unit.fdc.getDiskImage(0) : null;
    if (!image) return null;
    const out = isSf7Image(image)
      ? saveHfeOr(image, baseName(this.name), '.sf7', serializeSf7)
      : saveHfeOr(image, baseName(this.name), '.dsk', serializeDSK);
    this.unit.fdc.clearDirty(0);
    return out;
  }

  setWriteProtect(id: string, on: boolean): void {
    if (id === 'a') this.unit.fdc.writeProtect[0] = on;
  }

  image(id: string): DskImage | null { return id === 'a' ? this.unit.fdc.getDiskImage(0) : null; }

  /** The disk a snapshot carries. */
  saveState(w: StateWriter): void {
    const image = this.unit.fdc.getDiskImage(0);
    w.bool(image !== null);
    if (image) { w.str(this.name); writeDskImage(w, image); }
  }

  loadState(r: StateReader): void {
    if (!r.bool()) return this.eject('a');
    const name = r.str();
    this.insert('a', readDskImage(r), name);
  }
}
