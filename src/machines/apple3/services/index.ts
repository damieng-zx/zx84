import { M6502DebugService } from '@/debug/m6502/service.ts';
import type { MachineServices } from '@/machines/machine.ts';
import { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { SingleRomService } from '@/machines/shared/single-rom-service.ts';
import type { Apple3Machine } from '../apple3-machine.ts';
import { APPLE3_STATE_SPEC } from '../snapshots/apple3-state.ts';
import { Apple3DiskService } from './disks.ts';
import { Apple3FrameProbe } from './frame-probe.ts';
import { Apple3InputService } from './input.ts';
import { Apple3MediaService } from './media.ts';

export interface Apple3Services extends MachineServices {
  readonly media: Apple3MediaService;
  readonly disks: Apple3DiskService;
  readonly snapshots: NativeSnapshotService;
  readonly input: Apple3InputService;
  readonly probe: Apple3FrameProbe;
}

export function createApple3Services(machine: Apple3Machine): Apple3Services {
  const disks = new Apple3DiskService(machine);
  const snapshots = new NativeSnapshotService(APPLE3_STATE_SPEC, machine, () => machine.host);
  return {
    media: new Apple3MediaService(machine, disks, snapshots),
    roms: new SingleRomService(machine, () => machine.host),
    tape: null,
    disks,
    snapshots,
    input: new Apple3InputService(machine),
    probe: new Apple3FrameProbe(machine),
    debug: new M6502DebugService(machine),
  };
}
