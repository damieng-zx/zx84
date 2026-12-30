import { parseApple2Media, serializeApple2Media, type Apple2Disk } from '@/media/floppy/apple2-media.ts';
import { readApple2Disk, writeApple2Disk } from '@/media/floppy/apple2-disk-state.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import type { DiskService, DriveDescriptor, DriveMedia } from '@/machines/machine.ts';
import { baseName } from '@/machines/shared/disk-save.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { APPLE3_MAX_DRIVES } from '../apple3-disk.ts';
import type { Apple3Machine } from '../apple3-machine.ts';

const IDS = 'abcd';

/** The four drives, by SOS's names for them: .D1 is inside the machine. */
export class Apple3DiskService implements DiskService {
  private readonly names: string[] = new Array(APPLE3_MAX_DRIVES).fill('');

  constructor(private readonly machine: Apple3Machine) {}

  private unit(id: string): number { return Math.max(0, IDS.indexOf(id)); }

  get drives(): readonly DriveDescriptor[] {
    const { disk } = this.machine;
    return Array.from({ length: disk.fitted }, (_, unit) => ({
      id: IDS[unit],
      label: `.D${unit + 1}`,
      loaded: disk.getDiskImage(unit) !== null,
      mediaName: this.names[unit],
      writeProtected: disk.writeProtect[unit],
      motorOn: disk.motorOn && disk.currentDriveIndex === unit,
    }));
  }

  insert(id: string, media: DriveMedia, name: string): void {
    const unit = this.unit(id);
    this.machine.disk.insertDisk(media as DskImage, unit);
    this.names[unit] = name;
  }

  eject(id: string): void {
    const unit = this.unit(id);
    this.machine.disk.ejectDisk(unit);
    this.names[unit] = '';
  }

  /** The disk in the format it was loaded as, with everything written to it. */
  save(id: string): { data: Uint8Array; name: string } | null {
    const { disk } = this.machine;
    const unit = this.unit(id);
    const image = disk.getDiskImage(unit);
    if (!image) return null;
    disk.flushWrites(unit);
    const { data, ext } = serializeApple2Media(image);
    disk.clearDirty(unit);
    return { data, name: `${baseName(this.names[unit])}${ext}` };
  }

  setWriteProtect(id: string, on: boolean): void { this.machine.disk.setWriteProtect(this.unit(id), on); }

  image(id: string): DskImage | null { return this.machine.disk.getDiskImage(this.unit(id)); }

  mountImage(id: string, data: Uint8Array, name: string): void {
    if (this.unit(id) >= this.machine.disk.fitted) throw new Error('that drive is not connected');
    this.insert(id, parseApple2Media(data, name), name);
  }

  /** Put a disk back without disturbing the controller, after a page refresh. */
  reattachImage(id: string, data: Uint8Array, name: string): void {
    const { disk } = this.machine;
    const w = new StateWriter();
    disk.saveState(w);
    this.mountImage(id, data, name);
    disk.loadState(new StateReader(w.finish()));
  }

  saveState(w: StateWriter): void {
    const { disk } = this.machine;
    for (let unit = 0; unit < APPLE3_MAX_DRIVES; unit++) {
      const image = disk.getDiskImage(unit);
      w.bool(image !== null);
      if (!image) continue;
      w.str(this.names[unit]);
      w.bool(disk.writeProtect[unit]);
      writeApple2Disk(w, image);
    }
  }

  /** Reads everything before it changes a drive. */
  loadState(r: StateReader): void {
    const saved: ({ name: string; protect: boolean; image: Apple2Disk } | null)[] = [];
    for (let unit = 0; unit < APPLE3_MAX_DRIVES; unit++) {
      saved.push(r.bool() ? { name: r.str(), protect: r.bool(), image: readApple2Disk(r) } : null);
    }
    const { disk } = this.machine;
    saved.forEach((d, unit) => {
      if (d) {
        disk.insertDisk(d.image, unit);
        disk.writeProtect[unit] = d.protect;
      } else {
        disk.ejectDisk(unit);
      }
      this.names[unit] = d?.name ?? '';
    });
  }
}
