/** MZ-80 MediaService: cassettes, which start themselves where they can
 *  (autostart.ts), and zx84's own snapshots. */

import type { MediaService, MediaTargetId, MediaTypeDescriptor, MountResult } from '@/machines/machine.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { mzfBlocks, parseMzfFiles, type MzfFile } from '@/media/tape/sharp-mzf.ts';
import { wavToPulseBlocks } from '@/media/tape/wav.ts';
import { mz80StartKind } from '../autostart.ts';
import { MZ80_STATE } from '../snapshots/mz80-state.ts';
import type { Mz80Machine } from '../mz80-machine.ts';
import type { Mz80TapeService } from './tape.ts';

const TAPE_EXTENSIONS = ['.mzf', '.m12', '.mzt', '.wav'] as const;

export class Mz80MediaService implements MediaService {
  constructor(
    private readonly m: Mz80Machine,
    private readonly tape: Mz80TapeService,
    private readonly snapshots: NativeSnapshotService,
  ) {}

  accepts(): MediaTypeDescriptor[] {
    return [
      // The tape extensions must agree with the descriptor's tapeExtensions.
      ...TAPE_EXTENSIONS.map(ext => ({ ext, target: 'tape' })),
      { ext: MZ80_STATE.ext, target: 'snapshot' },
    ];
  }

  async mount(data: Uint8Array, filename: string, _target?: MediaTargetId): Promise<MountResult> {
    const name = filename.replace(/^.*[\\/]/, '');
    const ext = /\.[^.]*$/.exec(name.toLowerCase())?.[0] ?? '';
    if (ext === MZ80_STATE.ext) {
      const r = await this.snapshots.apply(data, name);
      if (r.needsReplay) return { ok: true, replay: true, message: r.message };
      return r.ok
        ? { ok: true, target: 'snapshot', mediaChanged: true, message: r.message }
        : { ok: false, message: r.message };
    }
    if (ext === '.wav') {
      const blocks = wavToPulseBlocks(data);
      if (blocks.length === 0) return { ok: false, message: `${name} is empty` };
      this.m.autostart.cancel();
      this.tape.mountBlocks(blocks, name);
      return { ok: true, target: 'tape', message: `Tape loaded: ${name} — type LOAD` };
    }
    if (!(TAPE_EXTENSIONS as readonly string[]).includes(ext)) {
      return { ok: false, message: `The ${this.m.variant.name} loads .mzf, .m12, .mzt and .wav cassettes and ${MZ80_STATE.ext} snapshots` };
    }
    let files: MzfFile[];
    try {
      files = parseMzfFiles(data);
    } catch (e) {
      return { ok: false, message: `${name}: ${(e as Error).message}` };
    }
    this.tape.mountBlocks(mzfBlocks(files), name);
    const { type } = files[0];
    const hint = type === 4 || type === 5
      ? 'made on an MZ-700, which the MZ-80 BASICs cannot read'
      : this.m.autostart.start(mz80StartKind(files[0]));
    return { ok: true, target: 'tape', message: `Tape loaded: ${name}${hint ? ` — ${hint}` : ''}` };
  }
}
