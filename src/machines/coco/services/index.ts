import { M6809DebugService } from '@/debug/m6809/service.ts';
import type { MachineServices } from '@/machines/machine.ts';
import type { DeckTapeService } from '@/machines/shared/deck-tape-service.ts';
import { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { COCO_STATE } from '../snapshots/coco-state.ts';
import type { CocoMachine } from '../coco-machine.ts';
import { CocoFrameProbe } from './frame-probe.ts';
import { CocoDiskService } from './disks.ts';
import { CocoInputService } from './input.ts';
import { CocoInspection } from './inspect.ts';
import { CocoMediaService } from './media.ts';
import { CocoRomService } from './roms.ts';
import { cocoTapeService } from './tape.ts';

export interface CocoServices extends MachineServices {
  readonly media: CocoMediaService;
  readonly roms: CocoRomService;
  readonly tape: DeckTapeService;
  readonly disks: CocoDiskService;
  readonly snapshots: NativeSnapshotService;
  readonly input: CocoInputService;
  readonly probe: CocoFrameProbe;
  readonly inspect: CocoInspection;
}

export function createCocoServices(machine: CocoMachine): CocoServices {
  const tape = cocoTapeService(machine);
  const snapshots = new NativeSnapshotService(COCO_STATE, machine, () => machine.host);
  const disks = new CocoDiskService(machine);
  return {
    media: new CocoMediaService(machine, tape, snapshots, disks),
    roms: new CocoRomService(machine, () => machine.host),
    tape,
    disks,
    snapshots,
    input: new CocoInputService(machine),
    probe: new CocoFrameProbe(machine),
    inspect: new CocoInspection(machine),
    debug: new M6809DebugService(machine),
  };
}
