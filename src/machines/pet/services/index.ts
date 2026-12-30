/**
 * The PET's service surface: the ROMs, the Datasette, the IEEE-488 disk drives,
 * programs and snapshots through media, the keyboard, the frame probe and the
 * 6502 debug family.
 */

import { M6502DebugService } from '@/debug/m6502/service.ts';
import type { MachineServices } from '@/machines/machine.ts';
import { CbmDiskService } from '@/machines/shared/cbm/disk-service.ts';
import { CbmFrameProbe } from '@/machines/shared/cbm/frame-probe.ts';
import { CbmInputService } from '@/machines/shared/cbm/input-service.ts';
import { CbmRomService, cbmRomSockets } from '@/machines/shared/cbm/rom-service.ts';
import { CbmTapeService } from '@/machines/shared/cbm/tape-service.ts';
import { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { tapFormat } from '@/media/tape/c64-tap.ts';
import { PET_ROMS } from '../models.ts';
import { PET_BASIC_START } from '../options.ts';
import type { PetMachine } from '../pet-machine.ts';
import { PET_STATE } from '../snapshots/pet-state.ts';
import { PetInspection } from './inspect.ts';
import { PetMediaService } from './media.ts';

export interface PetServices extends MachineServices {
  readonly media: PetMediaService;
  readonly roms: CbmRomService<never, null>;
  readonly tape: CbmTapeService;
  readonly disks: CbmDiskService;
  readonly snapshots: NativeSnapshotService;
  readonly input: CbmInputService<PetMachine>;
  readonly probe: CbmFrameProbe<PetMachine>;
  readonly inspect: PetInspection;
}

export function createPetServices(m: PetMachine): PetServices {
  const snapshots = new NativeSnapshotService(PET_STATE, m, () => m.host);
  // A PET .tap counts microseconds and says so (platform 3).
  const tape = new CbmTapeService(m, { fallbackName: 'pet', format: tapFormat(3, 0), basicStarts: [PET_BASIC_START] });
  const disks = new CbmDiskService(m.iec, () => m.host);
  const roms = PET_ROMS[m.model];
  return {
    media: new PetMediaService(m, tape, disks, snapshots),
    roms: new CbmRomService<never, null>(m, cbmRomSockets(roms.map((r) => r.label), roms.map((r) => r.size)), null),
    tape,
    disks,
    snapshots,
    input: new CbmInputService(m, ['', '']),
    probe: new CbmFrameProbe(m),
    inspect: new PetInspection(m),
    debug: new M6502DebugService(m),
  };
}
