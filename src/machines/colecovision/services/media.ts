/**
 * Colecovision MediaService — cartridge images, auto-booted via the BIOS title
 * screen, and `.cvstate` snapshots. ZIP unwrapping stays a shell concern.
 *
 * The service mutates the machine only; the cartridge-name signal, persistence
 * and machine restart stay shell reflection, keyed off MountResult.target.
 */

import type {
  MediaService, MediaTypeDescriptor, MediaTargetId, MountResult, SnapshotService,
} from '@/machines/machine.ts';
import { cartridgeHeader, cartridgeImage } from '../cartridge.ts';
import type { ColecovisionRomService } from './roms.ts';

function fail(message: string): MountResult { return { ok: false, message }; }

export class ColecovisionMediaService implements MediaService {
  constructor(
    private readonly roms: ColecovisionRomService,
    private readonly snapshots: SnapshotService,
  ) {}

  accepts(): MediaTypeDescriptor[] {
    return [
      { ext: '.col', target: 'cartridge' },
      { ext: '.rom', target: 'cartridge' },
      { ext: '.bin', target: 'cartridge' },
      { ext: '.cvstate', target: 'snapshot' },
    ];
  }

  async mount(data: Uint8Array, filename: string, _target?: MediaTargetId): Promise<MountResult> {
    if (/\.(col|rom|bin)$/i.test(filename)) {
      if (data.length === 0) return fail(`${filename} is empty`);
      const image = cartridgeImage(data);
      if (!image) {
        return fail(`${filename} is ${Math.ceil(data.length / 1024)}K; over 32K, only a MegaCart of 64K to 1M with its header in the last 16K is supported`);
      }
      // Into the 0x8000 window and power-cycle, so the BIOS finds and runs it.
      this.roms.cartridge.insert(image, filename);
      const note = cartridgeHeader(image) === null ? ' (no cartridge header, so the BIOS will not start it)' : '';
      return { ok: true, target: 'cartridge', message: `Cartridge: ${filename}${note}` };
    }

    // A state file carries its cartridge, so the ROM pane re-reads the slot.
    if (/\.cvstate$/i.test(filename)) {
      const r = await this.snapshots.apply(data, filename);
      if (r.needsReplay) return { ok: true, replay: true, message: r.message };
      return r.ok ? { ok: true, target: 'snapshot', mediaChanged: true, message: r.message } : fail(r.message);
    }

    return fail('ColecoVision accepts .col, .rom or .bin cartridges and .cvstate snapshots, or a .zip of one');
  }
}
