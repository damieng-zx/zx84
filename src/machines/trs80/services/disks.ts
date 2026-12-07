/**
 * Trs80DiskService — the four drives: on the Model I's Expansion Interface
 * cable (an FD1771), or the Model III's own (an FD1793).
 *
 * The drives are an option on both. Putting a disk in a drive fits them if
 * they were not, and resets the machine so the ROM boots the disk at
 * power-up, as it does on a real one. Media identity (the mounted filename)
 * is service state; the controller holds the parsed image.
 */

import { baseName } from '@/machines/shared/disk-save.ts';
import type { DiskService, DriveDescriptor, DriveMedia } from '@/machines/machine.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { readDskImage, writeDskImage } from '@/media/floppy/disk-state.ts';
import { parseDmk } from '@/media/floppy/dmk.ts';
import {
  detectTrs80Disk, fitsJv1, parseJv1, parseJv3, serializeJv1, serializeJv3,
} from '@/media/floppy/trs80-jv.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { EI_DRIVES } from '../expansion.ts';
import type { Trs80Machine } from '../trs80-machine.ts';

/** Drive ids in select-line order; the generic 'a'/'b' first so the shell's
 *  transport addresses them as on every machine. TRS-80 DOSes call them :0-:3. */
const UNIT_IDS = ['a', 'b', 'c', 'd'] as const;
export const TRS80_DRIVE_LABELS = [':0', ':1', ':2', ':3'] as const;

export interface ParsedTrs80Disk { image: DskImage; writeProtected: boolean }

/** Parse a JV1, JV3 or DMK image, or say why not. */
export function parseTrs80Disk(data: Uint8Array): ParsedTrs80Disk | string {
  switch (detectTrs80Disk(data)) {
    case 'dmk': return parseDmk(data) ?? 'its DMK header is damaged';
    case 'jv3': return parseJv3(data) ?? 'it is too short for a JV3 image';
    case 'jv1': {
      const image = parseJv1(data);
      return image ? { image, writeProtected: false } : 'it is not a whole number of 256-byte sectors';
    }
    default: return 'it is not a JV1, JV3 or DMK disk image';
  }
}

export class Trs80DiskService implements DiskService {
  private readonly names = new Map<number, string>();

  constructor(private readonly m: Trs80Machine) {}

  private static unitOf(id: string): number {
    const i = (UNIT_IDS as readonly string[]).indexOf(id);
    if (i >= 0) return i;
    const label = (TRS80_DRIVE_LABELS as readonly string[]).indexOf(id);
    if (label >= 0) return label;
    const n = Number(id);
    return Number.isInteger(n) && n >= 0 && n < EI_DRIVES ? n : 0;
  }

  get drives(): readonly DriveDescriptor[] {
    const fdc = this.m.fdc;
    const out: DriveDescriptor[] = [];
    for (let u = 0; u < EI_DRIVES; u++) {
      out.push({
        id: UNIT_IDS[u],
        label: TRS80_DRIVE_LABELS[u],
        loaded: fdc.getDiskImage(u) !== null,
        mediaName: this.names.get(u) ?? '',
        writeProtected: fdc.writeProtect[u],
        motorOn: this.m.disksFitted && fdc.motorOn && fdc.currentDrive === u,
      });
    }
    return out;
  }

  insert(id: string, media: DriveMedia, name: string): void {
    const unit = Trs80DiskService.unitOf(id);
    this.m.fdc.insertDisk(media as DskImage, unit);
    this.names.set(unit, name);
    if (!this.m.disksFitted) {
      // Fit the drives (on a Model I, plug the Expansion Interface in), then
      // power up again so the ROM sees them and boots drive 0's disk.
      this.m.setDisksFitted(true);
      this.m.powerCycle();
    }
  }

  eject(id: string): void {
    const unit = Trs80DiskService.unitOf(id);
    this.m.fdc.ejectDisk(unit);
    this.names.delete(unit);
  }

  image(id: string): DskImage | null {
    return this.m.fdc.getDiskImage(Trs80DiskService.unitOf(id));
  }

  /** JV1 when the disk still fits it (a plain Model I disk), JV3 otherwise
   *  (every Model III double-density disk). */
  save(id: string): { data: Uint8Array; name: string } | null {
    const img = this.image(id);
    if (!img) return null;
    const unit = Trs80DiskService.unitOf(id);
    const stem = baseName(this.names.get(unit) ?? '', `trs80-drive-${unit}`);
    const data = fitsJv1(img) ? serializeJv1(img) : serializeJv3(img, this.m.fdc.writeProtect[unit]);
    return { data, name: `${stem}.dsk` };
  }

  setWriteProtect(id: string, on: boolean): void {
    this.m.fdc.writeProtect[Trs80DiskService.unitOf(id)] = on;
  }

  saveState(w: StateWriter): void {
    const fdc = this.m.fdc;
    w.u8(EI_DRIVES);
    for (let u = 0; u < EI_DRIVES; u++) {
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
    if (n !== EI_DRIVES) throw new Error('Snapshot is corrupt (drive count)');
    const drives: { img: DskImage | null; name: string; protect: boolean }[] = [];
    for (let u = 0; u < n; u++) {
      const img = r.bool() ? readDskImage(r) : null;
      const name = img ? r.str() : '';
      drives.push({ img, name, protect: r.bool() });
    }
    const fdc = this.m.fdc;
    drives.forEach((d, u) => {
      if (d.img) { fdc.insertDisk(d.img, u); this.names.set(u, d.name); }
      else { fdc.ejectDisk(u); this.names.delete(u); }
      fdc.writeProtect[u] = d.protect;
    });
  }
}
