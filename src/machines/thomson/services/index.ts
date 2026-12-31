import { M6809DebugService } from '@/debug/m6809/service.ts';
import type { MachineServices } from '@/machines/machine.ts';
import type { DeckTapeService } from '@/machines/shared/deck-tape-service.ts';
import { NativeSnapshotService, type NativeStateSpec } from '@/machines/shared/native-state.ts';
import type { ThomsonMachine } from '../thomson-machine.ts';
import { ThomsonDisks } from './disks.ts';
import { ThomsonFrameProbe } from './frame-probe.ts';
import { ThomsonInputService } from './input.ts';
import { ThomsonInspection } from './inspect.ts';
import { ThomsonMedia } from './media.ts';
import { ThomsonRoms } from './roms.ts';
import { thomsonTapeService } from './tape.ts';

const NAMES: Readonly<Record<string, string>> = { mo5: 'MO5', to770: 'TO7/70' };

const STATE: NativeStateSpec = {
  magic: 'ZXTH', version: 1, ext: '.thomsonstate', machineName: 'Thomson', maxBody: 1 << 24,
  modelName: (model) => NAMES[model] ?? null,
};

export interface ThomsonServices extends MachineServices {
  readonly tape: DeckTapeService;
  readonly disks: ThomsonDisks;
  readonly roms: ThomsonRoms;
  readonly snapshots: NativeSnapshotService;
  readonly inspect: ThomsonInspection;
}

export function createThomsonServices(m: ThomsonMachine): ThomsonServices {
  const snapshots = new NativeSnapshotService(STATE, m, () => m.host);
  const roms = new ThomsonRoms(m, () => m.host);
  const tape = thomsonTapeService(m);
  const disks = new ThomsonDisks(m);
  return {
    media: new ThomsonMedia(m, tape, disks, snapshots),
    roms,
    tape,
    disks,
    snapshots,
    debug: new M6809DebugService(m),
    input: new ThomsonInputService(m),
    probe: new ThomsonFrameProbe(m),
    inspect: new ThomsonInspection(m),
  };
}
