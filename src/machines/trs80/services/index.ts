/**
 * Assembles the TRS-80's service surface. The disks are the Expansion
 * Interface's four drives.
 */

import type { MachineServices } from '@/machines/machine.ts';
import { Z80DebugService } from '@/debug/z80/service.ts';
import { SingleRomService } from '@/machines/shared/single-rom-service.ts';
import type { DeckTapeService } from '@/machines/shared/deck-tape-service.ts';
import { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { TRS80_STATE } from '../snapshots/trs80-state.ts';
import type { Trs80Machine } from '../trs80-machine.ts';
import { Trs80InputService } from './input.ts';
import { Trs80MediaService } from './media.ts';
import { Trs80FrameProbe } from './frame-probe.ts';
import { Trs80Inspection } from './inspect.ts';
import { trs80TapeService } from './tape.ts';
import { Trs80DiskService } from './disks.ts';

export interface Trs80Services extends MachineServices {
  readonly media: Trs80MediaService;
  readonly roms: SingleRomService<Trs80Machine>;
  readonly tape: DeckTapeService;
  readonly disks: Trs80DiskService;
  readonly snapshots: NativeSnapshotService;
  readonly input: Trs80InputService;
  readonly probe: Trs80FrameProbe;
  readonly inspect: Trs80Inspection;
}

export function createTrs80Services(m: Trs80Machine): Trs80Services {
  const tape = trs80TapeService(m);
  const snapshots = new NativeSnapshotService(TRS80_STATE, m, () => m.host);
  const disks = new Trs80DiskService(m);
  return {
    media: new Trs80MediaService(m, disks, tape, snapshots),
    roms: new SingleRomService(m, () => m.host),
    tape,
    disks,
    snapshots,
    input: new Trs80InputService(m),
    probe: new Trs80FrameProbe(m),
    inspect: new Trs80Inspection(m),
    debug: new Z80DebugService(m),
  };
}
