/**
 * Nc100MediaService — what a dropped file means on this machine.
 *
 * The NC100 loads and saves through its memory-card slot, so a `.card` (or
 * `.crd`) file is a card's raw contents and goes in the slot. A card is static
 * RAM: its image is a straight dump of the chips, a power of two from 16K to
 * 1MB. A `.nc100state` is zx84's own snapshot of the whole machine, card
 * included. There is no cassette.
 *
 * The NC200 has a floppy drive as well, for the PC's 720K disks: a plain `.img` or
 * any of the track-level formats.
 */

import type {
  MediaService, MediaTargetId, MediaTypeDescriptor, MountResult,
} from '@/machines/machine.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { parseFatFloppy } from '@/media/floppy/fat-image.ts';
import { CARD_DRIVE, CARD_EXTENSIONS } from '../constants.ts';
import type { Nc100Machine } from '../nc100-machine.ts';
import type { NcDiskService } from './disks.ts';

const CARD_EXT = /\.(card|crd)$/i;
const DISK_EXTS = ['.img', '.ima', '.dsk', '.hfe', '.scp', '.td0'] as const;
const DISK_EXT = /\.(img|ima|dsk|hfe|scp|td0)$/i;

export class Nc100MediaService implements MediaService {
  constructor(
    private readonly m: Nc100Machine,
    private readonly snapshots: NativeSnapshotService,
    private readonly disks: NcDiskService,
  ) {}

  accepts(): MediaTypeDescriptor[] {
    return [
      ...(this.m.board.floppy ? DISK_EXTS.map(ext => ({ ext, target: 'a' as const })) : []),
      ...CARD_EXTENSIONS.map(ext => ({ ext, target: CARD_DRIVE })),
      { ext: '.nc100state', target: 'snapshot' },
    ];
  }

  async mount(data: Uint8Array, filename: string, _target?: MediaTargetId): Promise<MountResult> {
    if (/\.nc100state$/i.test(filename)) {
      const r = await this.snapshots.apply(data, filename);
      if (r.needsReplay) return { ok: true, replay: true, message: r.message };
      return r.ok
        ? { ok: true, target: 'snapshot', mediaChanged: true, message: r.message }
        : { ok: false, message: r.message };
    }
    const { floppy } = this.m.board;
    if (floppy && DISK_EXT.test(filename)) return this.mountDisk(data, filename);
    if (!CARD_EXT.test(filename)) {
      const floppies = floppy ? 'disk images (.img, .dsk, .hfe, .scp or .td0), ' : '';
      return { ok: false, message: `${filename}: the ${this.m.model.toUpperCase()} loads ${floppies}memory-card images (.card or .crd) and .nc100state snapshots` };
    }
    try {
      this.disks.insert(CARD_DRIVE, data, filename);
    } catch (e) {
      return { ok: false, message: `${filename}: ${(e as Error).message}` };
    }
    return { ok: true, target: CARD_DRIVE, message: `Memory card: ${filename} (${data.length >> 10}K)` };
  }

  private mountDisk(data: Uint8Array, filename: string): MountResult {
    try {
      const image = parseFatFloppy(data, 'DOS IMG');
      if (!image) return { ok: false, message: `${filename}: not a disk image this drive can read` };
      this.disks.insert('a', image, filename);
    } catch (e) {
      return { ok: false, message: `${filename}: ${(e as Error).message}` };
    }
    return { ok: true, target: 'a', message: `Drive A: ${filename}` };
  }
}
