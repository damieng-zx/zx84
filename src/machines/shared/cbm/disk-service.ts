/**
 * CbmDiskService — a Commodore's disk drives as the Drives pane sees them: up to four,
 * devices 8 to 11 (ids a to d), each a 1541 (`.d64` and `.g64` disks, given
 * back in the format they came in), a 1571 (those and `.d71`) or a 1581
 * (`.d81`); on a Plus/4 or C16, devices 8 and 9 can be a 1551 (the 1541's
 * disks), and on a PET each is a 2031 (the same). The Drives pane's
 * "..." menu adds and removes drives and picks each one's model. A drive of a
 * model already fitted copies that drive's DOS ROM, so adding it is instant;
 * a model not yet fitted needs its ROM, so the machine is rebuilt to fetch it.
 */

import { baseName } from '@/machines/shared/disk-save.ts';
import type { DiskService, DriveDescriptor, DriveMedia, MachineHost } from '@/machines/machine.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { CBM_MAX_DRIVES, isCbmDriveModel } from './drive/drive-unit.ts';
import type { CbmDriveBus } from './drive-bus.ts';

export const CBM_DRIVE_IDS = 'abcd';

export class CbmDiskService implements DiskService {
  /** `host` reaches the shell, to rebuild the machine when a drive model
   *  needs a DOS ROM no fitted drive has. */
  constructor(private readonly m: CbmDriveBus, private readonly host: () => MachineHost | null) {}

  /** A drive's place on the bus from its pane id, or -1. */
  private indexOf(id: string): number {
    const i = CBM_DRIVE_IDS.indexOf(id);
    return i >= 0 && i < this.m.drives.length ? i : -1;
  }

  /** The drives on the bus, or none while the Hardware pane has them unplugged. */
  get drives(): readonly DriveDescriptor[] {
    return this.m.drives.map((drive, i) => ({
      id: CBM_DRIVE_IDS[i],
      label: `Drive ${8 + i}`,
      loaded: drive.loaded,
      mediaName: drive.mediaName,
      writeProtected: drive.writeProtected,
      motorOn: drive.motorOn,
    }));
  }

  /** The models the pane has set up, one per drive. */
  get driveModels(): readonly string[] { return this.m.driveModels; }

  /** Switch a drive to another model. Its disk cannot go with it (a 1541
   *  reads GCR, a 1581 MFM), so it comes out. A model fitted elsewhere lends
   *  its ROM; otherwise the machine is rebuilt, after the pane has saved the
   *  choice, to fetch the DOS ROM. */
  setDriveModel(index: number, model: string): void | Promise<void> {
    const m = this.m;
    if (!isCbmDriveModel(model) || index < 0 || index >= m.driveModels.length || m.driveModels[index] === model) return;
    if (!m.canFit(model, index)) return;
    if (m.drives.length > 0 && m.replaceDriveAt(index, model)) return;
    const models = [...m.driveModels];
    models[index] = model;
    m.driveModels = models;
    m.drives[index]?.ejectDisk();
    return this.rebuild();
  }

  /** Rebuild the machine to fetch a DOS ROM, once the caller has returned and
   *  the pane has saved the drive list. */
  private rebuild(): void | Promise<void> {
    const roms = this.host()?.roms;
    if (!roms) return;
    return new Promise(resolve => queueMicrotask(() => { roms.rebuild().then(resolve, resolve); }));
  }

  /** Add an empty drive below `after`, of the same model; the drives under it
   *  move down a device number. A 1551 can only be device 8 or 9, so a drive
   *  that would push one lower goes below it, and a drive below device 9 is one
   *  for the serial bus: of a model already there, or else a 1541, whose ROM
   *  the machine is rebuilt to fetch. False at the limit. */
  addDrive(after: number): boolean {
    const m = this.m;
    if (m.driveModels.length >= CBM_MAX_DRIVES) return false;
    const at = m.insertPlace(Math.min(Math.max(after, -1), m.driveModels.length - 1) + 1);
    let model = m.driveModels[at - 1] ?? m.driveModels[0] ?? m.defaultModel;
    if (!m.canFit(model, at)) model = m.driveModels.find(other => m.canFit(other, at)) ?? m.defaultModel;
    if (m.drives.length === 0) {
      m.driveModels = [...m.driveModels.slice(0, at), model, ...m.driveModels.slice(at)];
      return true;
    }
    if (m.driveModels.includes(model)) return m.insertDriveAt(at, model);
    m.driveModels = [...m.driveModels.slice(0, at), model, ...m.driveModels.slice(at)];
    void this.rebuild();
    return true;
  }

  /** Remove a drive and its disk; the drives under it move up. The last drive
   *  stays (the Hardware pane unplugs them all). */
  removeDrive(index: number): boolean {
    const m = this.m;
    if (m.driveModels.length <= 1 || index < 0 || index >= m.driveModels.length) return false;
    if (m.drives.length === 0) {
      m.driveModels = m.driveModels.filter((_, i) => i !== index);
      return true;
    }
    return m.removeDriveAt(index);
  }

  insert(id: string, media: DriveMedia, name: string): void {
    const drive = this.m.drives[this.indexOf(id)];
    if (!drive) throw new Error('that drive is not fitted');
    if (media instanceof Uint8Array) drive.mountImage(media, name);
    else drive.insertImage(media as DskImage, name);
  }

  eject(id: string): void {
    this.m.drives[this.indexOf(id)]?.ejectDisk();
  }

  /** The disk as it is now, writes included. */
  save(id: string): { data: Uint8Array; name: string } | null {
    const drive = this.m.drives[this.indexOf(id)];
    if (!drive?.loaded) return null;
    const saved = drive.saveImage();
    return saved ? { data: saved.data, name: `${baseName(drive.mediaName)}${saved.ext}` } : null;
  }

  setWriteProtect(id: string, on: boolean): void {
    this.m.drives[this.indexOf(id)]?.setWriteProtect(on);
  }

  image(id: string): DskImage | null {
    return this.m.drives[this.indexOf(id)]?.diskImage() ?? null;
  }

  /** Load a disk file into a drive (used by the media service). `reattach`
   *  puts back the disk a restored snapshot already had, without the drive
   *  noticing a change. */
  mountImage(id: string, data: Uint8Array, name: string, reattach = false): void {
    const drive = this.m.drives[this.indexOf(id)];
    if (!drive) throw new Error('the disk drive is not fitted (see the Hardware pane and the Drives pane)');
    drive.mountImage(data, name, reattach);
  }
}
