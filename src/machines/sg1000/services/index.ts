/**
 * Assembles the SG-1000 / SC-3000 service surface. The console has no cassette
 * port, so its tape service is null and the Tape pane stays hidden, and it cannot
 * take the disk drive.
 */

import type { MachineServices } from '@/machines/machine.ts';
import { Z80DebugService } from '@/debug/z80/service.ts';
import type { DeckTapeService } from '@/machines/shared/deck-tape-service.ts';
import { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { isSc3000 } from '../models.ts';
import type { Sg1000Machine } from '../sg1000-machine.ts';
import { SG1000_STATE } from '../snapshots/sg1000-state.ts';
import { Sf7000DiskService } from './disks.ts';
import { Sg1000FrameProbe } from './frame-probe.ts';
import { Sg1000InputService } from './input.ts';
import { Sc3000Inspection } from './inspect.ts';
import { Sg1000MediaService } from './media.ts';
import { Sg1000RomService } from './roms.ts';
import { sc3000TapeService } from './tape.ts';

export interface Sg1000Services extends MachineServices {
  readonly media: Sg1000MediaService;
  readonly roms: Sg1000RomService;
  readonly tape: DeckTapeService | null;
  readonly disks: Sf7000DiskService | null;
  readonly snapshots: NativeSnapshotService;
  readonly input: Sg1000InputService;
  readonly probe: Sg1000FrameProbe;
  readonly inspect?: Sc3000Inspection;
}

export function createSg1000Services(m: Sg1000Machine): Sg1000Services {
  const host = () => m.host;
  const roms = new Sg1000RomService(m, host);
  const tape = isSc3000(m.model) ? sc3000TapeService(m) : null;
  const disks = isSc3000(m.model) ? new Sf7000DiskService(m.sf7000) : null;
  const snapshots = new NativeSnapshotService(SG1000_STATE, m, host);
  return {
    media: new Sg1000MediaService(m, roms, tape, disks, snapshots),
    roms, tape, disks, snapshots,
    input: new Sg1000InputService(m),
    probe: new Sg1000FrameProbe(m),
    debug: new Z80DebugService(m),
    ...(isSc3000(m.model) && { inspect: new Sc3000Inspection(m) }),
  };
}
