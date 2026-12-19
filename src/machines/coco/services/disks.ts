/**
 * CocoDiskService: the four drives on the FD-500's cable ('a'-'d', Disk
 * BASIC's drives 0-3). They exist only while the controller is in the
 * cartridge port; with it out the list is empty and the Drives pane hides.
 */

import { baseName } from '@/machines/shared/disk-save.ts';
import type { DiskService, DriveDescriptor, DriveMedia } from '@/machines/machine.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { readDskImage, writeDskImage } from '@/media/floppy/disk-state.ts';
import { serializeDSK } from '@/media/floppy/dsk.ts';
import { serializeHFE } from '@/media/floppy/hfe.ts';
import { parseDmk } from '@/media/floppy/dmk.ts';
import { detectCocoDisk, jvcLayout, parseJvc, parseVdk, serializeJvc } from '@/media/floppy/coco-disk.ts';
import { COCO_DRIVES } from '../fd500.ts';
import type { CocoMachine } from '../coco-machine.ts';

const UNIT_IDS = ['a', 'b', 'c', 'd'] as const;
export const COCO_DRIVE_LABELS = ['Drive 0', 'Drive 1', 'Drive 2', 'Drive 3'] as const;

export interface ParsedCocoDisk { image: DskImage; writeProtected: boolean }

/** Parse a JVC, VDK or DMK image, or say why not. */
export function parseCocoDisk(data: Uint8Array): ParsedCocoDisk | string {
  switch (detectCocoDisk(data)) {
    case 'dmk': return parseDmk(data) ?? 'its DMK header is damaged';
    case 'vdk': {
      const image = parseVdk(data);
      return typeof image === 'string' ? image : { image, writeProtected: false };
    }
    default: {
      const image = parseJvc(data);
      return typeof image === 'string' ? image : { image, writeProtected: false };
    }
  }
}

export class CocoDiskService implements DiskService {
  private readonly names = new Map<number, string>();

  constructor(private readonly m: CocoMachine) {}

  private static unitOf(id: string): number {
    const i = (UNIT_IDS as readonly string[]).indexOf(id);
    if (i >= 0) return i;
    const n = Number(id);
    return Number.isInteger(n) && n >= 0 && n < COCO_DRIVES ? n : 0;
  }

  get drives(): readonly DriveDescriptor[] {
    const m = this.m;
    if (!m.fdcPresent) return [];
    const { fd500 } = m;
    const fdc = fd500.fdc;
    const out: DriveDescriptor[] = [];
    for (let u = 0; u < m.driveCount; u++) {
      out.push({
        id: UNIT_IDS[u],
        label: COCO_DRIVE_LABELS[u],
        loaded: fdc.getDiskImage(u) !== null,
        mediaName: this.names.get(u) ?? '',
        writeProtected: fdc.writeProtect[u],
        motorOn: fd500.motorOn && fd500.selectedDrive === u,
      });
    }
    return out;
  }

  insert(id: string, media: DriveMedia, name: string): void {
    const unit = CocoDiskService.unitOf(id);
    if (!this.m.fdcPresent) throw new Error('fit the disk controller in the Peripherals pane first');
    if (unit >= this.m.driveCount) throw new Error('that drive is not fitted');
    this.m.fd500.fdc.insertDisk(media as DskImage, unit);
    this.names.set(unit, name);
  }

  eject(id: string): void {
    const unit = CocoDiskService.unitOf(id);
    this.m.fd500.fdc.ejectDisk(unit);
    this.names.delete(unit);
  }

  image(id: string): DskImage | null {
    return this.m.fd500.fdc.getDiskImage(CocoDiskService.unitOf(id));
  }

  /** JVC when every track has the same layout (a Disk BASIC or OS-9 disk);
   *  HFE for an HFE disk; otherwise an extended DSK, which keeps each track. */
  save(id: string): { data: Uint8Array; name: string } | null {
    const img = this.image(id);
    if (!img) return null;
    const unit = CocoDiskService.unitOf(id);
    const stem = baseName(this.names.get(unit) ?? '', `coco-drive-${unit}`);
    let out: { data: Uint8Array; name: string };
    if (img.bitstream) out = { data: serializeHFE(img), name: `${stem}.hfe` };
    else if (jvcLayout(img)) out = { data: serializeJvc(img), name: `${stem}.dsk` };
    else out = { data: serializeDSK(img), name: `${stem}.edsk` };
    this.m.fd500.fdc.clearDirty(unit);
    return out;
  }

  setWriteProtect(id: string, on: boolean): void {
    this.m.fd500.fdc.writeProtect[CocoDiskService.unitOf(id)] = on;
  }

  saveState(w: StateWriter): void {
    const fdc = this.m.fd500.fdc;
    w.u8(COCO_DRIVES);
    for (let u = 0; u < COCO_DRIVES; u++) {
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
    if (n !== COCO_DRIVES) throw new Error('Snapshot is corrupt (drive count)');
    const drives: { img: DskImage | null; name: string; protect: boolean }[] = [];
    for (let u = 0; u < n; u++) {
      const img = r.bool() ? readDskImage(r) : null;
      const name = img ? r.str() : '';
      drives.push({ img, name, protect: r.bool() });
    }
    const fdc = this.m.fd500.fdc;
    drives.forEach((d, u) => {
      if (d.img) { fdc.insertDisk(d.img, u); this.names.set(u, d.name); }
      else { fdc.ejectDisk(u); this.names.delete(u); }
      fdc.writeProtect[u] = d.protect;
    });
  }
}
