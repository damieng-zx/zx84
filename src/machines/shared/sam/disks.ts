import { baseName } from '@/machines/shared/disk-save.ts';
import type { DiskService, DriveDescriptor, DriveMedia } from '@/machines/machine.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { readDskImage, writeDskImage } from '@/media/floppy/disk-state.ts';
import { serializeDSK } from '@/media/floppy/dsk.ts';
import { serializeHFE } from '@/media/floppy/hfe.ts';
import { parseDmk } from '@/media/floppy/dmk.ts';
import { detectCocoDisk, jvcLayout, parseJvc, parseVdk, serializeJvc, serializeVdk } from '@/media/floppy/coco-disk.ts';
import type { WD179x } from '@/cores/wd179x.ts';

export interface SamDiskController {
  readonly fdc: WD179x;
  readonly motorOn: boolean;
  readonly selectedDrive: number;
  readonly accesses: number;
}

interface Host {
  readonly fdcPresent: boolean;
  readonly driveCount: number;
}
const DRIVE_COUNT = 4;

const UNIT_IDS = ['a', 'b', 'c', 'd'] as const;

export interface ParsedCocoDisk { image: DskImage; writeProtected: boolean }

/** Parse a JVC, VDK or DMK image, or say why not. */
export function parseCocoDisk(data: Uint8Array): ParsedCocoDisk | string {
  switch (detectCocoDisk(data)) {
    case 'dmk': return parseDmk(data) ?? 'its DMK header is damaged';
    case 'vdk': {
      const image = parseVdk(data);
      return typeof image === 'string' ? image : { image, writeProtected: !!(data[10] & 1) };
    }
    default: {
      const image = parseJvc(data);
      return typeof image === 'string' ? image : { image, writeProtected: false };
    }
  }
}

export class SamDiskService implements DiskService {
  private readonly names = new Map<number, string>();
  /** The Drives pane's write-protect switch per drive. It stays as set when a
   *  disk is changed; a disk can add protection of its own (protectDisk). */
  private readonly protectSwitch = [false, false, false, false];

  constructor(
    private readonly m: Host,
    private readonly controller: SamDiskController,
    private readonly labels: readonly string[],
    readonly blankDiskFormat: 'vdk' | 'jvc',
  ) {}

  private static unitOf(id: string): number {
    const i = (UNIT_IDS as readonly string[]).indexOf(id);
    if (i >= 0) return i;
    const n = Number(id);
    return Number.isInteger(n) && n >= 0 && n < DRIVE_COUNT ? n : 0;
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
    const unit = SamDiskService.unitOf(id);
    if (!this.m.fdcPresent) throw new Error('fit the disk controller in the Peripherals pane first');
    if (unit >= this.m.driveCount) throw new Error('that drive is not fitted');
    this.controller.fdc.insertDisk(media as DskImage, unit);
    this.controller.fdc.writeProtect[unit] = this.protectSwitch[unit];
    this.names.set(unit, name);
  }

  eject(id: string): void {
    const unit = SamDiskService.unitOf(id);
    this.controller.fdc.ejectDisk(unit);
    this.controller.fdc.writeProtect[unit] = this.protectSwitch[unit];
    this.names.delete(unit);
  }

  image(id: string): DskImage | null {
    return this.controller.fdc.getDiskImage(SamDiskService.unitOf(id));
  }

  /** VDK or JVC when every track has the same layout,
   *  HFE for an HFE disk; otherwise an extended DSK, which keeps each track. */
  save(id: string): { data: Uint8Array; name: string } | null {
    const img = this.image(id);
    if (!img) return null;
    const unit = SamDiskService.unitOf(id);
    const fallback = this.blankDiskFormat === 'vdk' ? `dragon-drive-${unit + 1}` : `coco-drive-${unit}`;
    const stem = baseName(this.names.get(unit) ?? '', fallback);
    const layout = jvcLayout(img);
    let out: { data: Uint8Array; name: string };
    if (img.bitstream) out = { data: serializeHFE(img), name: `${stem}.hfe` };
    else if (this.blankDiskFormat === 'vdk' && layout?.sectorsPerTrack === 18
        && layout.firstSector === 1 && layout.sizeCode === 1) {
      out = { data: serializeVdk(img, this.controller.fdc.writeProtect[unit]), name: `${stem}.vdk` };
    } else if (layout) out = { data: serializeJvc(img), name: `${stem}.dsk` };
    else out = { data: serializeDSK(img), name: `${stem}.edsk` };
    this.controller.fdc.clearDirty(unit);
    return out;
  }

  setWriteProtect(id: string, on: boolean): void {
    const unit = SamDiskService.unitOf(id);
    this.protectSwitch[unit] = on;
    this.controller.fdc.writeProtect[unit] = on;
  }

  /** The disk just put in drive `id` is itself write-protected (a VDK or DMK
   *  records it). Lasts until the disk comes out or the switch is moved. */
  protectDisk(id: string): void {
    this.controller.fdc.writeProtect[SamDiskService.unitOf(id)] = true;
  }

  saveState(w: StateWriter): void {
    const fdc = this.controller.fdc;
    w.u8(DRIVE_COUNT);
    for (let u = 0; u < DRIVE_COUNT; u++) {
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
    if (n !== DRIVE_COUNT) throw new Error('Snapshot is corrupt (drive count)');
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
