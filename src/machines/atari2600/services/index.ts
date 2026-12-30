import { M6502DebugService } from '@/debug/m6502/service.ts';
import type { MachineServices } from '@/machines/machine.ts';
import { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import type { Atari2600Machine } from '../atari2600-machine.ts';
import { ATARI2600_STATE } from '../snapshots/atari2600-state.ts';
import { Atari2600FrameProbe } from './frame-probe.ts';
import { Atari2600Inspection } from './inspect.ts';
import { Atari2600InputService } from './input.ts';
import { Atari2600MediaService } from './media.ts';
import { Atari2600RomService } from './roms.ts';

export interface Atari2600Services extends MachineServices {
  readonly media: Atari2600MediaService;
  readonly roms: Atari2600RomService;
}

export function createAtari2600Services(machine: Atari2600Machine): Atari2600Services {
  const roms = new Atari2600RomService(machine, () => machine.host);
  const snapshots = new NativeSnapshotService(ATARI2600_STATE, machine, () => machine.host);
  return {
    media: new Atari2600MediaService(roms, snapshots),
    roms,
    tape: null,
    disks: null,
    snapshots,
    input: new Atari2600InputService(machine),
    probe: new Atari2600FrameProbe(machine),
    debug: new M6502DebugService(machine),
    inspect: new Atari2600Inspection(machine),
  };
}
