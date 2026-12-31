import type { DiskService, DriveDescriptor, DriveMedia } from '@/machines/machine.ts';
import { baseName, saveHfeOr, type SavedDisk } from '@/machines/shared/disk-save.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { readDskImage, writeDskImage } from '@/media/floppy/disk-state.ts';
import { parseSap, parseThomsonFd, serializeSap, serializeThomsonFd } from '@/media/floppy/thomson-disk.ts';
import { isHFE, parseHFE, serializeHFE } from '@/media/floppy/hfe.ts';
import { DISK_DRIVES } from '../cd90-640.ts';
import { DRIVE_LABELS } from '../meta.ts';
import type { ThomsonMachine } from '../thomson-machine.ts';

export const DISK_EXTENSIONS = ['.fd', '.sap', '.hfe'] as const;
const IDS = ['a', 'b'] as const;

/** A drive by the name the shell or a script has for it, or -1. */
export function driveUnit(id: string): number {
  const at = /^unit:([01])$/.exec(id);
  return at ? Number(at[1]) : (IDS as readonly string[]).indexOf(id);
}

/** Throws a message for the user when it is not a disk. */
export function parseThomsonDisk(data: Uint8Array, name: string): DskImage {
  if (isHFE(data)) return parseHFE(data);
  if (/\.sap$/i.test(name)) return parseSap(data);
  const image = parseThomsonFd(data);
  if (!image) throw new Error(`${data.length.toLocaleString('en')} bytes is not the size of a Thomson disk`);
  return image;
}

/** As the kind of file it came from if that can hold it, else as one that can. */
function saveDisk(image: DskImage, base: string, asSap: boolean): SavedDisk {
  const kinds: readonly (readonly [string, (image: DskImage) => Uint8Array | null])[] =
    [['.fd', serializeThomsonFd], ['.sap', serializeSap]];
  for (const [ext, serialize] of asSap ? [...kinds].reverse() : kinds) {
    const data = serialize(image);
    if (data) return { data, name: base + ext };
  }
  return { data: serializeHFE({ ...image, bitstream: { cells: [], layout: [] } }), name: `${base}.hfe` };
}

export class ThomsonDisks implements DiskService {
  private readonly names = ['', ''];

  constructor(private readonly machine: ThomsonMachine) {}

  private get fdc() { return this.machine.disk.fdc; }

  get drives(): readonly DriveDescriptor[] {
    const { disk, driveCount } = this.machine;
    if (!disk.present) return [];
    return IDS.slice(0, driveCount).map((id, unit) => ({
      id, label: DRIVE_LABELS[unit],
      loaded: this.fdc.getDiskImage(unit) !== null,
      mediaName: this.names[unit],
      writeProtected: this.fdc.isProtected(unit),
      motorOn: this.fdc.motorOn && disk.drive === unit,
      dirty: this.fdc.isDirty(unit),
    }));
  }

  insert(id: string, media: DriveMedia, name: string, dirty = false): void {
    const unit = driveUnit(id);
    if (!this.machine.disk.present) throw new Error('Fit the disk drives in the Peripherals pane first');
    if (unit < 0 || unit >= this.machine.driveCount) throw new Error('That drive is not fitted');
    this.fdc.mount(media instanceof Uint8Array ? parseThomsonDisk(media, name) : media, dirty, unit);
    this.names[unit] = name;
  }

  eject(id: string): void {
    const unit = driveUnit(id);
    if (unit < 0) return;
    this.fdc.mount(null, false, unit);
    this.names[unit] = '';
  }

  image(id: string): DskImage | null {
    const unit = driveUnit(id);
    return unit < 0 ? null : this.fdc.getDiskImage(unit);
  }

  save(id: string): SavedDisk | null {
    const unit = driveUnit(id);
    const image = this.image(id);
    if (!image) return null;
    const name = this.names[unit];
    const base = baseName(name, `thomson-drive-${unit * 2}`);
    const saved = image.bitstream
      ? saveHfeOr(image, base, '.hfe', serializeHFE) : saveDisk(image, base, /\.sap$/i.test(name));
    this.fdc.clearDirty(unit);
    return saved;
  }

  setWriteProtect(id: string, on: boolean): void {
    const unit = driveUnit(id);
    if (unit >= 0) this.fdc.setProtected(unit, on);
  }

  saveState(w: StateWriter): void {
    for (let unit = 0; unit < DISK_DRIVES; unit++) {
      const image = this.fdc.getDiskImage(unit);
      w.bool(image !== null);
      if (image) {
        writeDskImage(w, image);
        w.str(this.names[unit]);
        w.bool(this.fdc.isDirty(unit));
      }
      w.bool(this.fdc.isProtected(unit));
    }
  }

  loadState(r: StateReader): void {
    for (let unit = 0; unit < DISK_DRIVES; unit++) {
      if (r.bool()) {
        const image = readDskImage(r);
        this.names[unit] = r.str();
        this.fdc.mount(image, r.bool(), unit);
      } else this.eject(IDS[unit]);
      this.fdc.setProtected(unit, r.bool());
    }
  }
}
