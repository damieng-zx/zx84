/**
 * OsborneDiskService — drives A and B, single-sided 40-track 5¼" units.
 *
 * Disks come as ImageDisk, Teledisk, HFE or SCP images, which say how their
 * tracks are laid out, or as bare sectors, which are told apart by size:
 *
 *   102,400  single density, 40 × 10 × 256 bytes, FM
 *   204,800  double density, 40 × 5 × 1024 bytes, MFM
 *
 * They are saved as ImageDisk, which can hold either and a mixture.
 *
 * The CP/M option declares Osborne's double-density system disk as a hidden
 * boot disk for drive A, there while no disk of the user's is. Hidden disks have
 * no name.
 */

import { baseName, saveHfeOr } from '@/machines/shared/disk-save.ts';
import type { BootDiskRequest, DiskService, DriveDescriptor, DriveMedia } from '@/machines/machine.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { sniffDiskContainer } from '@/media/floppy/disk-detect.ts';
import type { DskImage, DskSector, DskTrack } from '@/media/floppy/disk-image.ts';
import { parseFloppyImage } from '@/media/floppy/hfe.ts';
import { readDskImage, writeDskImage } from '@/media/floppy/disk-state.ts';
import { serializeImd } from '@/media/floppy/imd.ts';
import { OSB_DRIVES } from '../constants.ts';
import type { OsborneMachine } from '../osborne-machine.ts';

const UNIT_IDS = ['a', 'b'] as const;

const TRACKS = 40;
/** The two Osborne formats; sectors are numbered from 1. */
const RAW_LAYOUTS = [
  { sectors: 10, n: 1, encoding: 'fm' },
  { sectors: 5, n: 3, encoding: 'mfm' },
] as const;

/** Lay out bare sectors by size, or null when the size is neither format's. */
function parseRaw(data: Uint8Array): DskImage | null {
  const layout = RAW_LAYOUTS.find(l => data.length === TRACKS * l.sectors * (128 << l.n));
  if (!layout) return null;
  const size = 128 << layout.n;
  const tracks: DskTrack[][] = [];
  for (let c = 0; c < TRACKS; c++) {
    const sectors: DskSector[] = [];
    const sectorMap = new Map<number, number>();
    for (let i = 0; i < layout.sectors; i++) {
      const at = (c * layout.sectors + i) * size;
      sectorMap.set(i + 1, i);
      sectors.push({ c, h: 0, r: i + 1, n: layout.n, st1: 0, st2: 0, data: data.slice(at, at + size) });
    }
    tracks.push([{ sectors, sectorMap, gap3: 82, filler: 0xE5, encoding: layout.encoding }]);
  }
  return { format: 'standard', numTracks: TRACKS, numSides: 1, tracks, diskFormat: 'Osborne 1', protection: '' };
}

/**
 * Put a track's sectors back in the order they pass the head, 1 upwards. CP/M
 * reads them off as the disk turns and only knows a disk by that order, but
 * ImageDisk lists a sector that it missed at first after all the others.
 */
function putInOrder(track: DskTrack | null | undefined): void {
  if (!track) return;
  const { sectors } = track;
  const layout = RAW_LAYOUTS.find(l => l.encoding === track.encoding && l.sectors === sectors.length);
  const ordered = [...sectors].sort((a, b) => a.r - b.r);
  if (!layout || ordered.some((s, i) => s.r !== i + 1 || s.n !== layout.n)) return;
  sectors.splice(0, sectors.length, ...ordered);
  ordered.forEach((s, i) => track.sectorMap.set(s.r, i));
}

/** Read a disk image; throws with the reason when it is not one. */
export function parseOsborneDisk(data: Uint8Array): DskImage {
  const container = sniffDiskContainer(data);
  if (container !== null) {
    const image = parseFloppyImage(data);
    if (container === 'imd') for (const sides of image.tracks) sides.forEach(putInOrder);
    // The detector knows the Spectrum's and the CPC's protections, and takes the
    // five 1K sectors of double density for one of them.
    image.protection = 'None';
    return image;
  }
  const raw = parseRaw(data);
  if (!raw) throw new Error('not an Osborne disk image (a bare image is 102,400 or 204,800 bytes)');
  return raw;
}

const CPM_DISK: BootDiskRequest = {
  source: 'osborne/os1sysd.imd', cacheKey: 'disk-osborne-cpm', parse: parseOsborneDisk,
};

export class OsborneDiskService implements DiskService {
  private readonly names = new Map<number, string>();

  constructor(private readonly m: OsborneMachine) {}

  /** The system disk is double density, so it needs the board. */
  get bootDisk(): BootDiskRequest | null {
    return this.m.bootDiskEnabled && this.m.hasDoubleDensity ? CPM_DISK : null;
  }

  setBootDiskEnabled(on: boolean): void { this.m.bootDiskEnabled = on; }

  /** The disk in drive A is the hidden one, and can be read. */
  get hiddenDiskIn(): boolean {
    return this.m.hasDoubleDensity && this.m.fdc.getDiskImage(0) !== null && !this.names.get(0);
  }

  private static unitOf(id: string): number { return id === 'b' || id === '1' ? 1 : 0; }

  get drives(): readonly DriveDescriptor[] {
    const fdc = this.m.fdc;
    return UNIT_IDS.map((id, u) => ({
      id,
      label: `${id.toUpperCase()}:`,
      loaded: fdc.getDiskImage(u) !== null,
      mediaName: this.names.get(u) ?? '',
      writeProtected: fdc.writeProtect[u],
      motorOn: fdc.motorOn && fdc.driveSelected && fdc.currentDrive === u,
    }));
  }

  insert(id: string, media: DriveMedia, name: string): void {
    const unit = OsborneDiskService.unitOf(id);
    if (unit === 0 && name) this.m.cancelStart();
    this.m.fdc.insertDisk(media as DskImage, unit);
    this.names.set(unit, name);
  }

  eject(id: string): void {
    const unit = OsborneDiskService.unitOf(id);
    if (unit === 0) this.m.cancelStart();
    this.m.fdc.ejectDisk(unit);
    this.names.delete(unit);
  }

  image(id: string): DskImage | null { return this.m.fdc.getDiskImage(OsborneDiskService.unitOf(id)); }

  save(id: string): { data: Uint8Array; name: string } | null {
    const image = this.image(id);
    if (!image) return null;
    const unit = OsborneDiskService.unitOf(id);
    const saved = saveHfeOr(image, baseName(this.names.get(unit) ?? '', `osborne-${UNIT_IDS[unit]}`), '.imd', serializeImd);
    this.m.fdc.clearDirty(unit);
    return saved;
  }

  setWriteProtect(id: string, on: boolean): void {
    this.m.fdc.writeProtect[OsborneDiskService.unitOf(id)] = on;
  }

  saveState(w: StateWriter): void {
    const fdc = this.m.fdc;
    w.u8(OSB_DRIVES);
    for (let u = 0; u < OSB_DRIVES; u++) {
      const image = fdc.getDiskImage(u);
      w.bool(image !== null);
      if (image) { writeDskImage(w, image); w.str(this.names.get(u) ?? ''); }
      w.bool(fdc.writeProtect[u]);
    }
  }

  /** Put the disks a snapshot carried in the drives. Reads everything before it
   *  changes a drive. */
  loadState(r: StateReader): void {
    if (r.u8() !== OSB_DRIVES) throw new Error('Snapshot is corrupt (drive count)');
    const drives = UNIT_IDS.map(() => {
      const image = r.bool() ? readDskImage(r) : null;
      return { image, name: image ? r.str() : '', protect: r.bool() };
    });
    drives.forEach(({ image, name, protect }, u) => {
      if (image) this.insert(UNIT_IDS[u], image, name); else this.eject(UNIT_IDS[u]);
      this.m.fdc.writeProtect[u] = protect;
    });
  }
}
