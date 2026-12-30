/**
 * PetMediaService: what a dropped file means on the PET. Tapes, programs and
 * disks as on every Commodore (`shared/cbm/media-service.ts`), and `.petstate`
 * snapshots. A program too big for a PET 2001's RAM gets it more.
 */

import type { MountResult } from '@/machines/machine.ts';
import type { CbmDiskService } from '@/machines/shared/cbm/disk-service.ts';
import { CbmMediaService } from '@/machines/shared/cbm/media-service.ts';
import type { CbmTapeService } from '@/machines/shared/cbm/tape-service.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import type { C64Program } from '@/media/tape/t64.ts';
import { PET_RAM_BYTES, petRamFor } from '../options.ts';
import type { PetMachine } from '../pet-machine.ts';
import { PET_STATE } from '../snapshots/pet-state.ts';

export class PetMediaService extends CbmMediaService<PetMachine> {
  constructor(m: PetMachine, tape: CbmTapeService, disks: CbmDiskService, snapshots: NativeSnapshotService) {
    super(m, tape, disks, snapshots, {
      stateExt: PET_STATE.ext,
      cartridgeExts: [],
      loads: 'The PET loads .tap tapes, .prg and .t64 programs, .d64 and .g64 disks and .petstate snapshots',
    });
  }

  protected mountCartridge(): MountResult { return { ok: false, message: 'The PET has no cartridge port' }; }

  /** Fit the RAM `prog` needs, if the RAM fitted will not do, and say so. */
  protected override fitFor(prog: C64Program): string {
    const { m } = this;
    if (m.model !== 'pet2001' || prog.start >= 0x8000) return '';
    const want = petRamFor(prog.start + prog.data.length, m.memory.ramSize);
    if (!want) return '';
    m.memory.fit(PET_RAM_BYTES[want], false);
    m.host?.setTextSetting?.('pet-ram', want);
    return ` (RAM set to ${want.toUpperCase()})`;
  }
}
