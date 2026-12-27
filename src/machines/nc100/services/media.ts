/**
 * Nc100MediaService — what a dropped file means on this machine.
 *
 * The NC100 loads and saves through its memory-card slot, so a `.card` (or
 * `.crd`) file is a card's raw contents and goes in the slot. A card is static
 * RAM: its image is a straight dump of the chips, a power of two from 16K to
 * 1MB. A `.nc100state` is zx84's own snapshot of the whole machine, card
 * included. There is no cassette and no floppy.
 */

import type {
  MediaService, MediaTargetId, MediaTypeDescriptor, MountResult,
} from '@/machines/machine.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import type { Nc100Machine } from '../nc100-machine.ts';

const CARD_EXT = /\.(card|crd)$/i;

export class Nc100MediaService implements MediaService {
  constructor(
    private readonly m: Nc100Machine,
    private readonly snapshots: NativeSnapshotService,
  ) {}

  accepts(): MediaTypeDescriptor[] {
    return [
      { ext: '.card', target: 'card' },
      { ext: '.crd', target: 'card' },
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
    if (!CARD_EXT.test(filename)) {
      return { ok: false, message: `${filename}: the NC100 loads memory-card images (.card or .crd) and .nc100state snapshots` };
    }
    try {
      this.m.insertCard(data, filename);
    } catch (e) {
      return { ok: false, message: `${filename}: ${(e as Error).message}` };
    }
    return { ok: true, target: 'card', message: `Memory card: ${filename} (${data.length >> 10}K)` };
  }
}
