import { Mcs48DebugService } from '@/debug/mcs48/service.ts';
import type { MachineServices } from '@/machines/machine.ts';
import { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { VIDEOPAC_STATE_SPEC } from '../snapshots/videopac-state.ts';
import type { VideopacMachine } from '../videopac-machine.ts';
import { VideopacFrameProbe } from './frame-probe.ts';
import { VideopacInputService } from './input.ts';
import { VideopacMediaService } from './media.ts';
import { VideopacRomService } from './roms.ts';

export interface VideopacServices extends MachineServices {
  readonly tape: null;
  readonly disks: null;
  readonly snapshots: NativeSnapshotService;
}

export function createVideopacServices(machine: VideopacMachine): VideopacServices {
  const snapshots = new NativeSnapshotService(VIDEOPAC_STATE_SPEC, machine, () => machine.host);
  return {
    media: new VideopacMediaService(machine, snapshots),
    roms: new VideopacRomService(machine, () => machine.host),
    tape: null,
    disks: null,
    snapshots,
    input: new VideopacInputService(machine.keyboard),
    probe: new VideopacFrameProbe(machine),
    debug: new Mcs48DebugService(machine),
  };
}
