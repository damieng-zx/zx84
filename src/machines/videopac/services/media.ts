import type { MediaService, MediaTypeDescriptor, MountResult } from '@/machines/machine.ts';
import { cartridgeProblem } from '../cartridge.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { VIDEOPAC_STATE_SPEC } from '../snapshots/videopac-state.ts';
import type { VideopacMachine } from '../videopac-machine.ts';

/** Cartridge images, which have no header (TOSEC and most others use `.bin`),
 *  and snapshots. */
export class VideopacMediaService implements MediaService {
  constructor(
    private readonly machine: VideopacMachine,
    private readonly snapshots: NativeSnapshotService,
  ) {}

  accepts(): MediaTypeDescriptor[] {
    return [
      { ext: '.bin', target: 'cartridge' },
      { ext: '.rom', target: 'cartridge' },
      { ext: VIDEOPAC_STATE_SPEC.ext, target: 'snapshot' },
    ];
  }

  async mount(data: Uint8Array, filename: string): Promise<MountResult> {
    if (filename.toLowerCase().endsWith(VIDEOPAC_STATE_SPEC.ext)) {
      const r = await this.snapshots.apply(data, filename);
      if (r.needsReplay) return { ok: true, replay: true, message: r.message };
      return r.ok ? { ok: true, target: 'snapshot', message: r.message } : { ok: false, message: r.message };
    }
    if (!/\.(bin|rom)$/i.test(filename)) {
      return { ok: false, message: 'The Videopac loads cartridge images (.bin or .rom) and .o2state snapshots' };
    }
    const problem = cartridgeProblem(data);
    if (problem === 'empty') return { ok: false, message: `${filename} is empty` };
    if (problem) {
      return { ok: false, message: `${filename} is ${data.length} bytes; zx84 knows no cartridge that size, apart from four 12K and 16K ones` };
    }
    this.machine.swapCartridge(data, filename);
    return { ok: true, target: 'cartridge', message: `Cartridge: ${filename}` };
  }
}
