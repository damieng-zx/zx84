import { Tms9900DebugService } from '@/debug/tms9900/service.ts';
import type { MachineServices } from '@/machines/machine.ts';
import { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { TI99_STATE } from '../snapshots/ti99-state.ts';
import type { Ti99Machine } from '../ti99-machine.ts';
import { Ti99DiskService } from './disks.ts';
import { Ti99FrameProbe } from './frame-probe.ts';
import { Ti99InputService } from './input.ts';
import { Ti99Inspection } from './inspect.ts';
import { Ti99MediaService } from './media.ts';
import { Ti99RomService } from './roms.ts';
import { Ti99TapeService } from './tape.ts';

export interface Ti99Services extends MachineServices {
  readonly media: Ti99MediaService;
  readonly roms: Ti99RomService;
  readonly tape: Ti99TapeService;
  readonly disks: Ti99DiskService;
  readonly snapshots: NativeSnapshotService;
  readonly input: Ti99InputService;
  readonly probe: Ti99FrameProbe;
  readonly inspect: Ti99Inspection;
}

export function createTi99Services(machine: Ti99Machine): Ti99Services {
  const snapshots = new NativeSnapshotService(TI99_STATE, machine, () => machine.host);
  const tape = new Ti99TapeService(machine);
  const disks = new Ti99DiskService(machine);
  return {
    media: new Ti99MediaService(machine, tape, disks, snapshots),
    roms: new Ti99RomService(machine),
    tape,
    disks,
    snapshots,
    input: new Ti99InputService(machine.keyboard, () => machine.autostart.cancel()),
    probe: new Ti99FrameProbe(machine),
    inspect: new Ti99Inspection(machine),
    debug: new Tms9900DebugService(machine),
  };
}
