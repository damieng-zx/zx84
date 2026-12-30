import type { MediaService, MediaTypeDescriptor, MountResult } from '@/machines/machine.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { Atari2600Cartridge } from '../cartridge.ts';
import { ATARI2600_STATE } from '../snapshots/atari2600-state.ts';
import type { Atari2600RomService } from './roms.ts';

/** A cartridge image, or a snapshot with one in it. */
export class Atari2600MediaService implements MediaService {
  constructor(private readonly roms: Atari2600RomService, private readonly snapshots: NativeSnapshotService) {}

  accepts(): MediaTypeDescriptor[] {
    return [
      ...['.a26', '.bin', '.rom'].map(ext => ({ ext, target: 'cartridge' as const })),
      { ext: ATARI2600_STATE.ext, target: 'snapshot' },
    ];
  }

  async mount(data: Uint8Array, filename: string): Promise<MountResult> {
    if (filename.toLowerCase().endsWith(ATARI2600_STATE.ext)) {
      const { ok, message, needsReplay } = await this.snapshots.apply(data, filename);
      return { ok, message, replay: needsReplay, target: 'snapshot', mediaChanged: ok };
    }
    if (!/\.(a26|bin|rom)$/i.test(filename)) {
      return { ok: false, message: 'The Atari 2600 loads .a26, .bin and .rom cartridge images and .a26state snapshots' };
    }
    if (!Atari2600Cartridge.fits(data.length)) {
      return { ok: false, message: `${filename} is ${data.length} bytes, which is not the size of a cartridge that works here` };
    }
    this.roms.cartridge.insert(data, filename);
    return { ok: true, target: 'cartridge', message: `Cartridge: ${filename}` };
  }
}
