import type { MediaService, MediaTargetId, MediaTypeDescriptor, MountResult } from '@/machines/machine.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import type { Apple3Machine } from '../apple3-machine.ts';
import { APPLE3_STATE_SPEC } from '../snapshots/apple3-state.ts';
import type { Apple3DiskService } from './disks.ts';

/** The contents, not the name, decide the format. */
const DISK_EXTENSIONS = ['dsk', 'do', 'po', 'nib', 'woz', '2mg', '2img'];

/** 5.25" disk images into the four drives. One put in the internal drive boots. */
export class Apple3MediaService implements MediaService {
  constructor(
    private readonly machine: Apple3Machine,
    private readonly disks: Apple3DiskService,
    private readonly snapshots: NativeSnapshotService,
  ) {}

  accepts(): MediaTypeDescriptor[] {
    return [
      ...DISK_EXTENSIONS.map(ext => ({ ext: `.${ext}`, target: 'a' })),
      { ext: APPLE3_STATE_SPEC.ext, target: 'snapshot' },
    ];
  }

  /** A drive by its id, or by the shell's `unit:N`. */
  private static unitOf(target: MediaTargetId | undefined): number {
    const unit = /^unit:([0-3])$/.exec(target ?? '');
    return unit ? Number(unit[1]) : Math.max(0, ['a', 'b', 'c', 'd'].indexOf(target ?? 'a'));
  }

  async mount(data: Uint8Array, filename: string, target?: MediaTargetId): Promise<MountResult> {
    const name = filename.toLowerCase();
    if (name.endsWith(APPLE3_STATE_SPEC.ext)) {
      const r = await this.snapshots.apply(data, filename);
      if (r.needsReplay) return { ok: true, replay: true, message: r.message };
      return r.ok
        ? { ok: true, target: 'snapshot', mediaChanged: true, message: r.message }
        : { ok: false, message: r.message };
    }
    if (!DISK_EXTENSIONS.includes(name.split('.').pop() ?? '')) {
      return { ok: false, message: 'Apple III accepts .dsk, .do, .po, .nib, .woz, .2mg and .a3state' };
    }
    const unit = Apple3MediaService.unitOf(target);
    const id = 'abcd'[unit];
    // The shell putting a disk back after a page refresh names the drive: the
    // restored machine is already running from it.
    const reattach = target === id && this.machine.refreshResumed;
    try {
      if (reattach) this.disks.reattachImage(id, data, filename);
      else this.disks.mountImage(id, data, filename);
    } catch (err) {
      return { ok: false, message: `Disk error: ${(err as Error).message}` };
    }
    const boots = unit === 0 && !reattach;
    if (boots) this.machine.bootDisc();
    return { ok: true, target: id, message: `.D${unit + 1} loaded: ${filename}${boots ? ' (booting)' : ''}` };
  }
}
