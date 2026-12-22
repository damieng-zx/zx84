/**
 * Trs80DiskService — the four drives: on the Model I's Expansion Interface
 * cable (an FD1771), or the Model III's own (an FD1793).
 *
 * The drives are an option on both. Putting a disk in a drive fits them if
 * they were not, and resets the machine so the ROM boots the disk at
 * power-up, as it does on a real one. Media identity (the mounted filename)
 * is service state; the controller holds the parsed image.
 *
 * The LDOS option declares LDOS 5.3.1 as a hidden boot disk for drive :0
 * (the Model I or Model III build, to match the ROM). The shell fetches and
 * mounts it whenever :0 has no disk of the user's, so a data disk with no
 * DOS on it can go in :1. LDOS is freely redistributable (MISOSYS's
 * permission, as Tim Mann's TRS-80 pages carry it).
 */

import { baseName } from '@/machines/shared/disk-save.ts';
import type { BootDiskRequest, DiskService, DriveDescriptor, DriveMedia } from '@/machines/machine.ts';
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

/** Parse an image or throw: the boot disk's parser (the shell catches). */
function parseOrThrow(data: Uint8Array): DskImage {
  const parsed = parseTrs80Disk(data);
  if (typeof parsed === 'string') throw new Error(`LDOS disk: ${parsed}`);
  return parsed.image;
}

const LDOS_MODEL1: BootDiskRequest = {
  source: 'trs80/ld1-531.dsk', cacheKey: 'disk-trs80-ldos-m1', parse: parseOrThrow,
};
const LDOS_MODEL3: BootDiskRequest = {
  source: 'trs80/ld3-531.dsk', cacheKey: 'disk-trs80-ldos-m3', parse: parseOrThrow,
};

export class Trs80DiskService implements DiskService {
  private readonly names = new Map<number, string>();

  /** The Drives pane's write-protect switch per drive. It stays as set when a
   *  disk is changed; a disk can add protection of its own (protectDisk). */
  private readonly protectSwitch = [false, false, false, false];

  constructor(private readonly m: Trs80Machine) {}

  get bootDisk(): BootDiskRequest | null {
    if (!this.m.bootDiskEnabled) return null;
    return this.m.variant.model3 ? LDOS_MODEL3 : LDOS_MODEL1;
  }

  setBootDiskEnabled(on: boolean): void {
    this.m.bootDiskEnabled = on;
  }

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
    this.m.fdc.writeProtect[unit] = this.protectSwitch[unit];
    this.names.set(unit, name);
    if (!this.m.disksFitted) {
      // Fit the drives (on a Model I, plug the Expansion Interface in), then
      // power up again so the ROM sees them and boots drive 0's disk.
      this.m.setDisksFitted(true);
      this.m.powerCycle();
    } else if (unit === 0 && this.m.awaitingBootDisk) {
      // The ROM powered up waiting for the system disk that has just come:
      // a Model I has hung on its first sector read, so press reset, as an
      // owner would once the disk is in.
      this.m.powerCycle();
    }
  }

  eject(id: string): void {
    const unit = Trs80DiskService.unitOf(id);
    this.m.fdc.ejectDisk(unit);
    this.m.fdc.writeProtect[unit] = this.protectSwitch[unit];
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
    this.m.fdc.clearDirty(unit);
    return { data, name: `${stem}.dsk` };
  }

  setWriteProtect(id: string, on: boolean): void {
    const unit = Trs80DiskService.unitOf(id);
    this.protectSwitch[unit] = on;
    this.m.fdc.writeProtect[unit] = on;
  }

  /** The disk just put in drive `id` is itself write-protected (a JV3 or DMK
   *  records it). Lasts until the disk comes out or the switch is moved. */
  protectDisk(id: string): void {
    this.m.fdc.writeProtect[Trs80DiskService.unitOf(id)] = true;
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
