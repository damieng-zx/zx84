/**
 * Plus4MediaService — what a dropped file means on the Plus/4 and C16: the
 * files every Commodore takes (`shared/cbm/media-service.ts`), with
 *
 *  - `.crt`, `.bin`  a cartridge (see `cartridge.ts`).
 *  - `.plus4state`  a zx84 snapshot.
 *
 * A 1551 takes the 1541's disks.
 */

import type { MountResult } from '@/machines/machine.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import type { CbmDiskService } from '@/machines/shared/cbm/disk-service.ts';
import { CbmMediaService } from '@/machines/shared/cbm/media-service.ts';
import type { CbmTapeService } from '@/machines/shared/cbm/tape-service.ts';
import type { Plus4Machine } from '../plus4-machine.ts';
import { parsePlus4Cartridge } from '../cartridge.ts';
import { PLUS4_STATE } from '../snapshots/plus4-state.ts';

export class Plus4MediaService extends CbmMediaService<Plus4Machine> {
  constructor(m: Plus4Machine, tape: CbmTapeService, disks: CbmDiskService, snapshots: NativeSnapshotService) {
    super(m, tape, disks, snapshots, {
      stateExt: PLUS4_STATE.ext,
      cartridgeExts: ['.crt', '.bin'],
      loads: 'The Plus/4 loads .tap tapes, .prg and .t64 programs, .d64, .g64, .d71 and .d81 disks, .crt and .bin cartridges and .plus4state snapshots',
    });
  }

  protected mountCartridge(data: Uint8Array, name: string): MountResult {
    const parsed = parsePlus4Cartridge(data, name);
    if ('error' in parsed) return { ok: false, message: `${parsed.error}: ${name}` };
    this.m.mountCartridge(parsed.cart, name);
    return { ok: true, target: 'cartridge', message: `Cartridge: ${name}` };
  }
}
