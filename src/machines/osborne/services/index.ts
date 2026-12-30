/** Assembles the Osborne 1's service surface. There is no tape. */

import type { MachineServices } from '@/machines/machine.ts';
import { Z80DebugService } from '@/debug/z80/service.ts';
import { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { SingleRomService } from '@/machines/shared/single-rom-service.ts';
import type { OsborneMachine } from '../osborne-machine.ts';
import { OSBORNE_STATE } from '../snapshots/osborne-state.ts';
import { OsborneDiskService } from './disks.ts';
import { OsborneFrameProbe } from './frame-probe.ts';
import { OsborneInputService } from './input.ts';
import { OsborneInspection } from './inspect.ts';
import { OsborneMediaService } from './media.ts';

export interface OsborneServices extends MachineServices {
  readonly media: OsborneMediaService;
  readonly roms: SingleRomService<OsborneMachine>;
  readonly tape: null;
  readonly disks: OsborneDiskService;
  readonly snapshots: NativeSnapshotService;
  readonly input: OsborneInputService;
  readonly probe: OsborneFrameProbe;
  readonly inspect: OsborneInspection;
}

export function createOsborneServices(m: OsborneMachine): OsborneServices {
  const disks = new OsborneDiskService(m);
  const snapshots = new NativeSnapshotService(OSBORNE_STATE, m, () => m.host);
  return {
    media: new OsborneMediaService(disks, snapshots),
    roms: new SingleRomService(m, () => m.host),
    tape: null,
    disks,
    snapshots,
    input: new OsborneInputService(m),
    probe: new OsborneFrameProbe(m),
    inspect: new OsborneInspection(m),
    debug: new Z80DebugService(m),
  };
}
