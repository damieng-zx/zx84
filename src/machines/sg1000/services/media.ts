/**
 * SG-1000 / SC-3000 MediaService: cartridges, `.sgstate` snapshots and, on the
 * SC-3000, cassettes, and disks once the SF-7000 has taken the cartridge's place. ZIP unwrapping stays a shell concern.
 */

import type {
  MediaService, MediaTypeDescriptor, MediaTargetId, MountResult, SnapshotService,
} from '@/machines/machine.ts';
import type { DeckTapeService } from '@/machines/shared/deck-tape-service.ts';
import { parseSf7 } from '@/media/floppy/sf7-disk.ts';
import { sgBoard } from '../cartridge.ts';
import type { Sg1000Machine } from '../sg1000-machine.ts';
import type { Sf7000DiskService } from './disks.ts';
import type { Sg1000RomService } from './roms.ts';
import { SC3000_TAPE_PATTERN } from './tape.ts';

const CARTRIDGE_PATTERN = /\.(?:sg|sc|rom|bin)$/i;
const DISK_EXTENSIONS = ['.sf7', '.dsk', '.hfe', '.scp', '.td0'] as const;
const DISK_PATTERN = /\.(?:sf7|dsk|hfe|scp|td0)$/i;

function fail(message: string): MountResult { return { ok: false, message }; }

export class Sg1000MediaService implements MediaService {
  constructor(
    private readonly m: Sg1000Machine,
    private readonly roms: Sg1000RomService,
    private readonly tape: DeckTapeService | null,
    private readonly disks: Sf7000DiskService | null,
    private readonly snapshots: SnapshotService,
  ) {}

  accepts(): MediaTypeDescriptor[] {
    const types: MediaTypeDescriptor[] = this.m.sf7000.fitted
      ? DISK_EXTENSIONS.map(ext => ({ ext, target: 'a' as const }))
      : ['.sg', '.sc', '.rom', '.bin'].map(ext => ({ ext, target: 'cartridge' as const }));
    if (this.tape) types.push(...['.wav', '.bit', '.csw', '.tzx'].map(ext => ({ ext, target: 'tape' as const })));
    types.push({ ext: '.sgstate', target: 'snapshot' });
    return types;
  }

  async mount(data: Uint8Array, filename: string, _target?: MediaTargetId): Promise<MountResult> {
    if (CARTRIDGE_PATTERN.test(filename)) {
      const slot = this.roms.cartridge;
      if (!slot) return fail('The SF-7000 is in the cartridge slot; remove it in the Peripherals pane to use a cartridge');
      try {
        slot.insert(data, filename);
      } catch (err) {
        return fail(`${filename}: ${(err as Error).message}`);
      }
      const memory = this.m.memory;
      const note = memory.tablet ? ' (draw with the mouse: see the Mouse pane)'
        : memory.cartridgeRam.length > 0 ? ` (${sgBoard(memory.cartridgeBoard).label})` : '';
      return { ok: true, target: 'cartridge', message: `Cartridge: ${filename}${note}` };
    }

    if (SC3000_TAPE_PATTERN.test(filename)) {
      if (!this.tape) return fail('The SG-1000 has no cassette port; choose the SC-3000');
      if (!await this.tape.mountBytes(data, filename)) return fail(`${filename} is not a tape the SC-3000 can read`);
      this.m.cassette.userOverride = false;   // a new tape waits for the program
      return { ok: true, target: 'tape', message: `Cassette: ${filename} (type LOAD)` };
    }

    if (DISK_PATTERN.test(filename)) {
      if (!this.disks) return fail('The SG-1000 has no disk drive; choose the SC-3000');
      if (!this.m.sf7000.fitted) return fail('Fit the SF-7000 in the Peripherals pane to use disks');
      try {
        this.disks.insert('a', parseSf7(data), filename);
      } catch (err) {
        return fail(`${filename}: ${(err as Error).message}`);
      }
      return { ok: true, target: 'a', message: `Drive A: ${filename}` };
    }

    // A state file carries its cartridge, so the ROM pane re-reads the slot.
    if (/\.sgstate$/i.test(filename)) {
      const r = await this.snapshots.apply(data, filename);
      if (r.needsReplay) return { ok: true, replay: true, message: r.message };
      return r.ok ? { ok: true, target: 'snapshot', mediaChanged: true, message: r.message } : fail(r.message);
    }

    return fail(this.m.sf7000.fitted
      ? 'The SF-7000 accepts .sf7, .dsk, .hfe, .scp or .td0 disks, .wav, .bit, .csw or .tzx cassettes and .sgstate snapshots, or a .zip of one'
      : this.tape
      ? 'The SC-3000 accepts .sg, .sc, .rom or .bin cartridges, .wav, .bit, .csw or .tzx cassettes and .sgstate snapshots, or a .zip of one'
      : 'The SG-1000 accepts .sg, .sc, .rom or .bin cartridges and .sgstate snapshots, or a .zip of one');
  }
}
