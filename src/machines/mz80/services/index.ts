/** Assembles the MZ-80's service surface: a cassette and no disks. */

import type { MachineServices } from '@/machines/machine.ts';
import { Z80DebugService } from '@/debug/z80/service.ts';
import { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { SingleRomService } from '@/machines/shared/single-rom-service.ts';
import { MZ80_STATE } from '../snapshots/mz80-state.ts';
import type { Mz80Machine } from '../mz80-machine.ts';
import { Mz80FrameProbe } from './frame-probe.ts';
import { Mz80InputService } from './input.ts';
import { Mz80Inspection } from './inspect.ts';
import { Mz80MediaService } from './media.ts';
import { Mz80TapeService } from './tape.ts';

export interface Mz80Services extends MachineServices {
  readonly media: Mz80MediaService;
  readonly roms: SingleRomService<Mz80Machine>;
  readonly tape: Mz80TapeService;
  readonly disks: null;
  readonly snapshots: NativeSnapshotService;
  readonly input: Mz80InputService;
  readonly probe: Mz80FrameProbe;
  readonly inspect: Mz80Inspection;
}

export function createMz80Services(m: Mz80Machine): Mz80Services {
  const tape = new Mz80TapeService(m);
  const snapshots = new NativeSnapshotService(MZ80_STATE, m, () => m.host);
  return {
    media: new Mz80MediaService(m, tape, snapshots),
    roms: new SingleRomService(m, () => m.host),
    tape,
    disks: null,
    snapshots,
    input: new Mz80InputService(m),
    probe: new Mz80FrameProbe(m),
    inspect: new Mz80Inspection(m),
    debug: new Z80DebugService(m),
  };
}
