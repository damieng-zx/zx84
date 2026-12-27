/**
 * C64MediaService — what a dropped file means on the 64: the files every
 * Commodore takes (`shared/cbm/media-service.ts`), with
 *
 *  - `.crt`  a cartridge. The machine starts over with it.
 *  - `.c64state`  a zx84 snapshot.
 */

import type { MountResult } from '@/machines/machine.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import type { CbmDiskService } from '@/machines/shared/cbm/disk-service.ts';
import { CbmMediaService } from '@/machines/shared/cbm/media-service.ts';
import type { CbmTapeService } from '@/machines/shared/cbm/tape-service.ts';
import type { C64Machine } from '../c64-machine.ts';
import { C64_CART_TYPE_NAMES, parseCrt } from '../cartridge.ts';
import { C64_STATE } from '../snapshots/c64-state.ts';

export class C64MediaService extends CbmMediaService<C64Machine> {
  constructor(m: C64Machine, tape: CbmTapeService, disks: CbmDiskService, snapshots: NativeSnapshotService) {
    super(m, tape, disks, snapshots, {
      stateExt: C64_STATE.ext,
      cartridgeExts: ['.crt'],
      loads: 'The C64 loads .tap tapes, .t64 and .prg programs, .d64, .g64, .d71 and .d81 disks, .crt cartridges and .c64state snapshots',
    });
  }

  protected mountCartridge(data: Uint8Array, name: string): MountResult {
    const parsed = parseCrt(data);
    if ('error' in parsed) return { ok: false, message: `${parsed.error}: ${name}` };
    this.m.mountCartridge(parsed.cart, name);
    const kind = parsed.cart.type === 'normal' ? '' : ` (${C64_CART_TYPE_NAMES[parsed.cart.type]})`;
    return { ok: true, target: 'cartridge', message: `Cartridge: ${name}${kind}` };
  }
}
