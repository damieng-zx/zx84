/**
 * Assembles the Colecovision's service surface.
 * A console: no cassette and no floppy drives — those services are null and
 * the generic panes hide themselves via `descriptor.ui`. Snapshots are zx84's
 * own `.cvstate` (see snapshots/colecovision-state.ts).
 */

import type { MachineServices } from '@/machines/machine.ts';
import type { ColecovisionMachine } from '@/machines/colecovision/colecovision-machine.ts';
import { Z80DebugService } from '@/debug/z80/service.ts';
import { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { COLECOVISION_STATE } from '../snapshots/colecovision-state.ts';
import { ColecovisionInputService } from './input.ts';
import { ColecovisionRomService } from './roms.ts';
import { ColecovisionMediaService } from './media.ts';
import { ColecovisionFrameProbe } from './frame-probe.ts';

export interface ColecovisionServices extends MachineServices {
  readonly media: ColecovisionMediaService;
  readonly roms: ColecovisionRomService;
  readonly tape: null;
  readonly disks: null;
  readonly snapshots: NativeSnapshotService;
  readonly input: ColecovisionInputService;
  readonly probe: ColecovisionFrameProbe;
}

export function createColecovisionServices(m: ColecovisionMachine): ColecovisionServices {
  const host = () => m.host;
  const roms = new ColecovisionRomService(m, host);
  const snapshots = new NativeSnapshotService(COLECOVISION_STATE, m, host);
  return {
    media: new ColecovisionMediaService(roms, snapshots),
    roms, snapshots,
    tape: null, disks: null,
    input: new ColecovisionInputService(m),
    probe: new ColecovisionFrameProbe(m),
    debug: new Z80DebugService(m),
  };
}
