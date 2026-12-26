/**
 * Atari 5200 media: cartridges, and zx84's own snapshots. The console has no
 * port for anything else.
 */

import type { MediaService, MediaTypeDescriptor, MountResult } from '@/machines/machine.ts';
import type { AtariMachine } from '../atari-machine.ts';
import { parse5200Cartridge } from '../cartridge-5200.ts';
import type { AtariRomService } from './roms.ts';

function fail(message: string): MountResult { return { ok: false, message }; }

export class Atari5200MediaService implements MediaService {
  constructor(private readonly roms: AtariRomService, private readonly m: AtariMachine) {}

  accepts(): MediaTypeDescriptor[] {
    return [
      { ext: '.a52', target: 'cartridge' },
      { ext: '.car', target: 'cartridge' },
      { ext: '.bin', target: 'cartridge' },
      { ext: '.rom', target: 'cartridge' },
      { ext: '.a8state', target: 'snapshot' },
    ];
  }

  async mount(data: Uint8Array, filename: string): Promise<MountResult> {
    if (/\.a8state$/i.test(filename)) {
      const r = await this.m.services.snapshots.apply(data, filename);
      if (r.needsReplay) return { ok: true, replay: true, message: r.message };
      return r.ok ? { ok: true, target: 'snapshot', mediaChanged: true, message: r.message } : fail(r.message);
    }
    if (/\.(a52|car|bin|rom)$/i.test(filename)) {
      const parsed = parse5200Cartridge(data);
      if ('error' in parsed) return fail(`${parsed.error}: ${filename}`);
      this.roms.cartridge.insert(data, filename);
      return { ok: true, target: 'cartridge', message: `Cartridge: ${filename}` };
    }
    return fail('The Atari 5200 accepts .a52/.car/.bin/.rom cartridges and .a8state snapshots');
  }
}
