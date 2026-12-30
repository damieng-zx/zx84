/**
 * The drives of a WD179x controller that is an add-on of its own (a disk
 * cartridge, a card in an expansion box). Media identity (the mounted file name)
 * is service state; the controller holds the parsed image. A machine adds how a
 * disk is saved.
 */

import type { DiskService, DriveDescriptor, DriveMedia } from '@/machines/machine.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { readDskImage, writeDskImage } from '@/media/floppy/disk-state.ts';
import type { WD179x } from '@/cores/wd179x.ts';

export interface WdDiskController {
  readonly fdc: WD179x;
  readonly motorOn: boolean;
  readonly selectedDrive: number;
  readonly accesses: number;
}

export interface WdDiskHost {
  readonly fdcPresent: boolean;
  readonly driveCount: number;
}

/** The units the controller keeps, however many drives are fitted. */
const UNITS = 4;
const UNIT_IDS = ['a', 'b', 'c', 'd'] as const;

export abstract class WdDiskService implements DiskService {
  protected readonly names = new Map<number, string>();
  /** The Drives pane's write-protect switch per drive. It stays as set when a
   *  disk is changed; a disk can add protection of its own (protectDisk). */
  private readonly protectSwitch = [false, false, false, false];

  constructor(
    protected readonly m: WdDiskHost,
    protected readonly controller: WdDiskController,
    private readonly labels: readonly string[],
  ) {}

  protected static unitOf(id: string): number {
    const i = (UNIT_IDS as readonly string[]).indexOf(id);
    if (i >= 0) return i;
    const n = Number(id);
    return Number.isInteger(n) && n >= 0 && n < UNITS ? n : 0;
  }

  get drives(): readonly DriveDescriptor[] {
    const m = this.m;
    if (!m.fdcPresent) return [];
    const { fdc } = this.controller;
    const out: DriveDescriptor[] = [];
    for (let u = 0; u < m.driveCount; u++) {
      out.push({
        id: UNIT_IDS[u],
        label: this.labels[u],
        loaded: fdc.getDiskImage(u) !== null,
        mediaName: this.names.get(u) ?? '',
        writeProtected: fdc.writeProtect[u],
        motorOn: this.controller.motorOn && this.controller.selectedDrive === u,
      });
    }
    return out;
  }

  insert(id: string, media: DriveMedia, name: string): void {
    const unit = WdDiskService.unitOf(id);
    if (!this.m.fdcPresent) throw new Error('fit the disk controller in the Peripherals pane first');
    if (unit >= this.m.driveCount) throw new Error('that drive is not fitted');
    this.controller.fdc.insertDisk(media as DskImage, unit);
    this.controller.fdc.writeProtect[unit] = this.protectSwitch[unit];
    this.names.set(unit, name);
  }

  eject(id: string): void {
    const unit = WdDiskService.unitOf(id);
    this.controller.fdc.ejectDisk(unit);
    this.controller.fdc.writeProtect[unit] = this.protectSwitch[unit];
    this.names.delete(unit);
  }

  image(id: string): DskImage | null {
    return this.controller.fdc.getDiskImage(WdDiskService.unitOf(id));
  }

  abstract save(id: string): { data: Uint8Array; name: string } | null;

  setWriteProtect(id: string, on: boolean): void {
    const unit = WdDiskService.unitOf(id);
    this.protectSwitch[unit] = on;
    this.controller.fdc.writeProtect[unit] = on;
  }

  /** The disk just put in drive `id` is itself write-protected (a VDK or DMK
   *  records it). Lasts until the disk comes out or the switch is moved. */
  protectDisk(id: string): void {
    this.controller.fdc.writeProtect[WdDiskService.unitOf(id)] = true;
  }

  saveState(w: StateWriter): void {
    const fdc = this.controller.fdc;
    w.u8(UNITS);
    for (let u = 0; u < UNITS; u++) {
      const img = fdc.getDiskImage(u);
      w.bool(img !== null);
      if (img) { writeDskImage(w, img); w.str(this.names.get(u) ?? ''); }
      w.bool(fdc.writeProtect[u]);
    }
  }

  /** Put the drives a snapshot carried in place of the mounted ones. Reads
   *  everything before it changes a drive. */
  loadState(r: StateReader): void {
    const n = r.u8();
    if (n !== UNITS) throw new Error('Snapshot is corrupt (drive count)');
    const drives: { img: DskImage | null; name: string; protect: boolean }[] = [];
    for (let u = 0; u < n; u++) {
      const img = r.bool() ? readDskImage(r) : null;
      const name = img ? r.str() : '';
      drives.push({ img, name, protect: r.bool() });
    }
    const fdc = this.controller.fdc;
    drives.forEach((d, u) => {
      if (d.img) { fdc.insertDisk(d.img, u); this.names.set(u, d.name); }
      else { fdc.ejectDisk(u); this.names.delete(u); }
      fdc.writeProtect[u] = d.protect;
    });
  }
}
