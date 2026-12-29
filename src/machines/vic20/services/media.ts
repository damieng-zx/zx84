/**
 * Vic20MediaService — what a dropped file means on the VIC-20: the files every
 * Commodore takes (`shared/cbm/media-service.ts`), with
 *
 *  - `.crt`, `.a0`, `.20`, `.40`, `.60`  a cartridge (see `cartridge.ts`); so
 *    is a `.prg` that loads at $A000 with the autostart signature.
 *  - `.vic20state`  a zx84 snapshot.
 *
 * A program is written for a memory size, and its load address says which:
 * one at $1001 for an unexpanded machine, $0401 for the 3K, $1201 for 8K or
 * more, or machine code somewhere in the expansion blocks. When the RAM
 * fitted does not suit it, the RAM it needs is fitted first (the Hardware
 * pane follows), then the machine starts over with the program.
 */

import type { MountResult } from '@/machines/machine.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import type { CbmDiskService } from '@/machines/shared/cbm/disk-service.ts';
import { CbmMediaService } from '@/machines/shared/cbm/media-service.ts';
import type { CbmTapeService } from '@/machines/shared/cbm/tape-service.ts';
import type { C64Program } from '@/media/tape/t64.ts';
import type { Vic20Machine } from '../vic20-machine.ts';
import { VIC20_CART_EXTS, isCartridgePrg, parseVic20Cartridge } from '../cartridge.ts';
import { VIC20_RAM_LABELS, vic20ExpansionFor, vic20RamChoiceFor } from '../options.ts';
import { VIC20_STATE } from '../snapshots/vic20-state.ts';

export class Vic20MediaService extends CbmMediaService<Vic20Machine> {
  constructor(m: Vic20Machine, tape: CbmTapeService, disks: CbmDiskService, snapshots: NativeSnapshotService) {
    super(m, tape, disks, snapshots, {
      stateExt: VIC20_STATE.ext,
      cartridgeExts: VIC20_CART_EXTS,
      loads: 'The VIC-20 loads .tap tapes, .prg and .t64 programs, .d64, .g64, .d71 and .d81 disks, .crt/.a0/.20/.40/.60 cartridges and .vic20state snapshots',
    });
  }

  protected override isCartridge(name: string, data: Uint8Array): boolean {
    return super.isCartridge(name, data) || (/\.prg$/i.test(name) && isCartridgePrg(data));
  }

  protected mountCartridge(data: Uint8Array, name: string): MountResult {
    const parsed = parseVic20Cartridge(data, name);
    if ('error' in parsed) return { ok: false, message: `${parsed.error}: ${name}` };
    this.m.mountCartridge(parsed.cart, name);
    return { ok: true, target: 'cartridge', message: `Cartridge: ${name}` };
  }

  /** Fit the RAM `prog` needs, if the RAM fitted will not do, and say what changed. */
  protected override fitFor(prog: C64Program): string {
    const m = this.m;
    const want = vic20ExpansionFor(prog.start, prog.data.length, m.memory.expansion);
    if (!want) return '';
    m.setRamExpansion(want);
    const choice = vic20RamChoiceFor(want) ?? 'none';
    m.host?.setTextSetting?.('vic20-ram', choice);
    m.host?.setFlagSetting?.('vic20-blk5', want.blk5);
    return ` (RAM set to ${VIC20_RAM_LABELS[choice]}${want.blk5 ? ' and BLK5' : ''})`;
  }
}
