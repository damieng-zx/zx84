/** Osborne 1 MediaService: disks, in drive A unless a drive is named, and
 *  `.osbornestate` snapshots. */

import type { MediaService, MediaTargetId, MediaTypeDescriptor, MountResult } from '@/machines/machine.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { OSBORNE_STATE } from '../snapshots/osborne-state.ts';
import { parseOsborneDisk, type OsborneDiskService } from './disks.ts';

const EXTENSIONS = ['.imd', '.td0', '.hfe', '.scp', '.img', '.dsk'] as const;

export class OsborneMediaService implements MediaService {
  constructor(private readonly disks: OsborneDiskService, private readonly snapshots: NativeSnapshotService) {}

  accepts(): MediaTypeDescriptor[] { return EXTENSIONS.map(ext => ({ ext, target: 'a' })); }

  async mount(data: Uint8Array, filename: string, target?: MediaTargetId): Promise<MountResult> {
    const name = filename.replace(/^.*[\\/]/, '');
    if (name.toLowerCase().endsWith(OSBORNE_STATE.ext)) {
      const r = await this.snapshots.apply(data, name);
      if (r.needsReplay) return { ok: true, replay: true, message: r.message };
      // A state carries its own disks: the panes read them again.
      return r.ok ? { ok: true, target: 'snapshot', mediaChanged: true, message: r.message } : { ok: false, message: r.message };
    }
    if (!EXTENSIONS.some(ext => name.toLowerCase().endsWith(ext))) {
      return { ok: false, message: 'The Osborne 1 loads .imd, .td0, .hfe, .scp, .img and .dsk disks and .osbornestate snapshots (or a .zip of one)' };
    }
    const id = target === 'b' || target === 'unit:1' ? 'b' : 'a';
    try {
      this.disks.insert(id, parseOsborneDisk(data), name);
    } catch (e) {
      return { ok: false, message: `${name}: ${(e as Error).message}` };
    }
    return { ok: true, target: id, message: `Disk in drive ${id.toUpperCase()}: ${name}` };
  }
}
