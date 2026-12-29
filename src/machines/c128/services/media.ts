/**
 * C128MediaService — what a dropped file means on the 128: the files every
 * Commodore takes (`shared/cbm/media-service.ts`), with
 *
 *  - `.crt`  a cartridge: a 64 board (the machine starts in C64 mode for it) or
 *            a 128 function ROM. The machine starts over with it.
 *  - `.c128state`  a zx84 snapshot.
 *
 * A BASIC program says which mode it is for by where it starts: BASIC 7.0's at
 * $1C01 starts the 128 in C128 mode, the 64's at $0801 starts it in C64 mode.
 */

import type { MountResult } from '@/machines/machine.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { C64_CART_TYPE_NAMES } from '@/machines/shared/cbm/cartridge.ts';
import type { CbmDiskService } from '@/machines/shared/cbm/disk-service.ts';
import { CbmMediaService } from '@/machines/shared/cbm/media-service.ts';
import type { CbmTapeService } from '@/machines/shared/cbm/tape-service.ts';
import type { C128Machine } from '../c128-machine.ts';
import { C128_CART_TYPE_NAMES, parseC128Cartridge } from '../function-rom.ts';
import { C128_STATE } from '../snapshots/c128-state.ts';

export class C128MediaService extends CbmMediaService<C128Machine> {
  constructor(m: C128Machine, tape: CbmTapeService, disks: CbmDiskService, snapshots: NativeSnapshotService) {
    super(m, tape, disks, snapshots, {
      stateExt: C128_STATE.ext,
      cartridgeExts: ['.crt'],
      loads: 'The C128 loads .tap tapes, .t64 and .prg programs, .d64, .g64, .d71 and .d81 disks, .crt cartridges and .c128state snapshots',
    });
  }

  protected mountCartridge(data: Uint8Array, name: string): MountResult {
    const parsed = parseC128Cartridge(data, name);
    if ('error' in parsed) return { ok: false, message: `${parsed.error}: ${name}` };
    let kind = '';
    if ('rom' in parsed) {
      this.m.mountCartridge(parsed.rom, name);
      kind = ` (128 function ROM, ${C128_CART_TYPE_NAMES[parsed.rom.type]})`;
    } else {
      this.m.mountCartridge(parsed.cart, name);
      if (parsed.cart.type !== 'normal') kind = ` (${C64_CART_TYPE_NAMES[parsed.cart.type]})`;
    }
    return { ok: true, target: 'cartridge', message: `Cartridge: ${name}${kind}` };
  }
}
