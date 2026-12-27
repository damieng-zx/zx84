/**
 * The C64's service surface: the Datasette, the 1541 disk drive, programs and
 * snapshots through media, the ROMs, and the 6502 debug family.
 */

import type { MachineServices } from '@/machines/machine.ts';
import { M6502DebugService } from '@/debug/m6502/service.ts';
import { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import type { C64Cartridge } from '../cartridge.ts';
import type { C64Machine } from '../c64-machine.ts';
import { C64_STATE } from '../snapshots/c64-state.ts';
import { CbmDiskService } from '@/machines/shared/cbm/disk-service.ts';
import { CbmFrameProbe } from '@/machines/shared/cbm/frame-probe.ts';
import type { CbmRomService } from '@/machines/shared/cbm/rom-service.ts';
import { CbmTapeService } from '@/machines/shared/cbm/tape-service.ts';
import { tapFormat } from '@/media/tape/c64-tap.ts';
import { C64Inspection } from './inspect.ts';
import { C64InputService } from './input.ts';
import { C64MediaService } from './media.ts';
import { c64RomService } from './roms.ts';

export interface C64Services extends MachineServices {
  readonly media: C64MediaService;
  readonly roms: CbmRomService<C64Cartridge>;
  readonly tape: CbmTapeService;
  readonly disks: CbmDiskService;
  readonly snapshots: NativeSnapshotService;
  readonly input: C64InputService;
  readonly probe: CbmFrameProbe<C64Machine>;
  readonly inspect: C64Inspection;
}

export function createC64Services(m: C64Machine): C64Services {
  // An NTSC 64 records in its own cycles, and says so in the .tap's header.
  const tape = new CbmTapeService(m, { fallbackName: 'c64', format: tapFormat(0, m.timing.ntsc ? 1 : 0) });
  const disks = new CbmDiskService(m.iec, () => m.host);
  const snapshots = new NativeSnapshotService(C64_STATE, m, () => m.host);
  return {
    media: new C64MediaService(m, tape, disks, snapshots),
    roms: c64RomService(m),
    tape,
    disks,
    snapshots,
    input: new C64InputService(m),
    probe: new CbmFrameProbe(m),
    inspect: new C64Inspection(m),
    debug: new M6502DebugService(m),
  };
}
