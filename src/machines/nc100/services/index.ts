/**
 * The NC100's and NC200's service surface. Neither has a cassette and only the
 * NC200 has a floppy, so those services are null; media routing puts card images
 * in the memory-card slot, and snapshots are zx84's own `.nc100state`.
 */

import type { MachineHost, MachineServices } from '@/machines/machine.ts';
import type { Nc100Machine } from '../nc100-machine.ts';
import { Z80DebugService } from '@/debug/z80/service.ts';
import { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { SingleRomService } from '@/machines/shared/single-rom-service.ts';
import { NC100_STATE } from '../snapshots/nc100-state.ts';
import { Nc100InputService } from './input.ts';
import { Nc100MediaService } from './media.ts';
import { NcDiskService } from './disks.ts';
import { Nc100FrameProbe } from './frame-probe.ts';
import { Nc100Inspection } from './inspect.ts';

export interface Nc100Services extends MachineServices {
  readonly media: Nc100MediaService;
  readonly roms: SingleRomService<Nc100Machine>;
  readonly tape: null;
  readonly disks: NcDiskService | null;
  readonly snapshots: NativeSnapshotService;
  readonly input: Nc100InputService;
  readonly probe: Nc100FrameProbe;
  readonly inspect: Nc100Inspection;
}

export function createNc100Services(
  m: Nc100Machine,
  host: () => MachineHost | null,
): Nc100Services {
  const snapshots = new NativeSnapshotService(NC100_STATE, m, host);
  const disks = m.board.floppy ? new NcDiskService(m) : null;
  return {
    media: new Nc100MediaService(m, snapshots, disks),
    roms: new SingleRomService(m, host),
    tape: null,
    disks,
    snapshots,
    input: new Nc100InputService(m),
    probe: new Nc100FrameProbe(m),
    inspect: new Nc100Inspection(m),
    debug: new Z80DebugService(m),
  };
}
