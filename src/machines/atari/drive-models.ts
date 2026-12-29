/**
 * Atari disk drive models, and the disk geometries each can read.
 *
 * Every drive here sits on the SIO bus as D1:/D2: and speaks the same command
 * set; what differs is the media it can handle:
 *
 *   810    single density only: 720 sectors of 128 bytes (90K)
 *   1050   adds enhanced ("dual") density: 1040 sectors of 128 bytes (130K)
 *   XF551  adds true double density, 256-byte sectors: 720 (180K) on one
 *          side, 1440 (360K) on both; and answers the PERCOM configuration
 *          query DOSes use to ask a drive its format
 *   SIO2PC a PC (or APE / SIO2SD) serving image files as a drive: any ATR,
 *          hard-disk sized ones included (up to 65,535 sectors), with PERCOM.
 *          The default, since collections hold images no physical drive reads
 *
 * A disk the drive cannot read fails on the real machine with a device error
 * (status 144) rather than a timeout: the drive answers, it just cannot find
 * the sectors. The SIO fast path reproduces that.
 */

import type { AtariDisk } from '@/media/floppy/atr.ts';

export type AtariDriveModel = '810' | '1050' | 'xf551' | 'sio2pc';

export const ATARI_DRIVE_MODELS: readonly {
  readonly value: AtariDriveModel;
  readonly label: string;
  readonly title: string;
}[] = [
  { value: '810', label: 'Atari 810', title: 'Single density only (90K disks)' },
  { value: '1050', label: 'Atari 1050', title: 'Single and enhanced density (90K and 130K disks)' },
  { value: 'xf551', label: 'Atari XF551', title: 'Single, enhanced and double density, double-sided (up to 360K)' },
  { value: 'sio2pc', label: 'SIO2PC (any image)', title: 'A PC serving disk images: any size, hard-disk images included' },
];

export const DEFAULT_DRIVE_MODEL: AtariDriveModel = 'sio2pc';

/** SIO addresses eight disk drives ($31-$38); the Drives pane offers four,
 *  which is as many as the DOSes of the day configure. */
export const ATARI_MAX_DRIVES = 4;
export const ATARI_DEFAULT_DRIVE_COUNT = 2;

/** The drives fitted by default: two of the default model. */
export const DEFAULT_DRIVE_MODELS: readonly AtariDriveModel[] =
  Array.from({ length: ATARI_DEFAULT_DRIVE_COUNT }, () => DEFAULT_DRIVE_MODEL);

const SD_SECTORS = 720;
const ED_SECTORS = 1040;
const DSDD_SECTORS = 1440;

export function isAtariDriveModel(value: unknown): value is AtariDriveModel {
  return value === '810' || value === '1050' || value === 'xf551' || value === 'sio2pc';
}

/** A saved drive list made safe: unknown models fall back to the default,
 *  and the list is held to one to `ATARI_MAX_DRIVES` drives. Anything that is
 *  not a list at all is the default pair. */
export function normalizeDriveModels(value: unknown): AtariDriveModel[] {
  if (!Array.isArray(value) || value.length === 0) return [...DEFAULT_DRIVE_MODELS];
  return value.slice(0, ATARI_MAX_DRIVES).map(v => (isAtariDriveModel(v) ? v : DEFAULT_DRIVE_MODEL));
}

/** True when `model` can read `disk`. */
export function driveReads(model: AtariDriveModel, disk: AtariDisk): boolean {
  if (model === 'sio2pc') return true;
  if (disk.sectorSize > 256) return false; // hard-disk images need a PC behind them
  if (disk.sectorSize === 256) return model === 'xf551' && disk.sectorCount <= DSDD_SECTORS;
  if (disk.sectorCount <= SD_SECTORS) return true;
  return model !== '810' && disk.sectorCount <= ED_SECTORS;
}

/** The cheapest drive that reads `disk` (SIO2PC reads anything). */
export function minimumDriveFor(disk: AtariDisk): AtariDriveModel {
  for (const m of ['810', '1050', 'xf551'] as const) if (driveReads(m, disk)) return m;
  return 'sio2pc';
}

/** Enhanced density: 128-byte sectors past the single-density count. */
export function isEnhancedDensity(disk: AtariDisk): boolean {
  return disk.sectorSize === 128 && disk.sectorCount > SD_SECTORS;
}

/** Only the XF551 understands the PERCOM read/write configuration commands
 *  ($4E/$4F) and the 1050's enhanced-density format command ($22) is not on
 *  the 810. */
export function driveHasPercom(model: AtariDriveModel): boolean { return model === 'xf551' || model === 'sio2pc'; }
export function driveFormatsEnhanced(model: AtariDriveModel): boolean { return model !== '810'; }

/**
 * The 12-byte PERCOM block describing `disk`: tracks, step rate, sectors per
 * track (high, low), sides - 1, density (0 FM, 4 MFM), bytes per sector
 * (high, low), drive present ($FF), then three unused bytes.
 */
export function percomBlock(disk: AtariDisk): Uint8Array {
  // A hard-disk image is described as one track holding every sector.
  const floppy = disk.sectorCount <= DSDD_SECTORS;
  const tracks = floppy ? 40 : 1;
  const spt = floppy ? disk.sectorsPerTrack : disk.sectorCount;
  const sides = floppy && disk.sectorCount > tracks * spt ? 2 : 1;
  const mfm = disk.sectorSize >= 256 || (floppy && isEnhancedDensity(disk));
  return new Uint8Array([
    tracks, 1, (spt >> 8) & 0xFF, spt & 0xFF, sides - 1, mfm ? 4 : 0,
    (disk.sectorSize >> 8) & 0xFF, disk.sectorSize & 0xFF, 0xFF, 0, 0, 0,
  ]);
}

/**
 * The four blocks an XF551 ever reports (Altirra Hardware Reference Manual,
 * table 80): sectors per track, sides - 1, density and bytes per sector vary,
 * around 40 tracks, step rate 0 (6 ms), and $01 and $41 in bytes 8 and 9.
 */
function xf551Block(sectorsPerTrack: number, sides: number, density: number, sectorSize: number): readonly number[] {
  return [40, 0, 0, sectorsPerTrack, sides - 1, density, sectorSize >> 8, sectorSize & 0xFF, 0x01, 0x41, 0, 0];
}
const XF551_SD = xf551Block(18, 1, 0, 128);
const XF551_ED = xf551Block(26, 1, 4, 128);
const XF551_SSDD = xf551Block(18, 1, 4, 256);
const XF551_DSDD = xf551Block(18, 2, 4, 256);

/**
 * The block a drive keeps when a program writes `block`, or null when the
 * drive refuses it. A program finds out what was accepted by reading it back.
 *
 * The XF551 (manual, chapter 10.23) refuses nothing. It looks only for what
 * tells its four formats apart, in this order: 26 sectors a track is enhanced
 * density, under 256 bytes a sector single, one side single-sided double, and
 * anything else double-sided double. SIO2PC keeps the block as written.
 */
export function acceptPercom(model: AtariDriveModel, block: Uint8Array | null): Uint8Array | null {
  if (!block || block.length < 12 || !driveHasPercom(model)) return null;
  if (model !== 'xf551') return block.slice(0, 12);
  const perTrack = (block[2] << 8) | block[3];
  if (perTrack === 26) return new Uint8Array(XF551_ED);
  if (block[6] === 0) return new Uint8Array(XF551_SD);
  return new Uint8Array(block[4] === 0 ? XF551_SSDD : XF551_DSDD);
}

/**
 * The block a drive reports: the one a program last wrote to it, else the one
 * that describes the disk in it. The XF551 cannot tell how many sides a
 * double-density disk uses, and takes every one to be double-sided.
 */
export function percomReport(model: AtariDriveModel, disk: AtariDisk, written: Uint8Array | null): Uint8Array {
  // Taken as this drive would, in case it was written to the model fitted before.
  const kept = acceptPercom(model, written);
  if (kept) return kept;
  if (model !== 'xf551') return percomBlock(disk);
  if (disk.sectorSize >= 256) return new Uint8Array(XF551_DSDD);
  return new Uint8Array(isEnhancedDensity(disk) ? XF551_ED : XF551_SD);
}

/** The format bits of the drive status byte for a PERCOM block: bit 5 for a
 *  sector size above 255 bytes (double density), bit 6 for two sides, bit 7
 *  for 26 sectors a track (enhanced density). */
export function percomStatusBits(block: Uint8Array): number {
  const perTrack = (block[2] << 8) | block[3];
  return (block[6] !== 0 ? 0x20 : 0) | (block[4] > 0 ? 0x40 : 0) | (perTrack === 26 ? 0x80 : 0);
}
