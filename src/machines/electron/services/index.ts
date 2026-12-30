import { M6502DebugService } from '@/debug/m6502/service.ts';
import { AcornDiskService } from '@/machines/shared/acorn/disk-service.ts';
import { BbcBasicInspection } from '@/machines/shared/acorn/inspect.ts';
import type { AcornServices } from '@/machines/shared/acorn/services.ts';
import { AcornTapeService } from '@/machines/shared/acorn-tape-service.ts';
import { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import type { ElectronMachine } from '../electron-machine.ts';
import { ELECTRON_STATE_SPEC } from '../snapshots/electron-state.ts';
import { ElectronFrameProbe } from './frame-probe.ts';
import { ElectronInputService } from './input.ts';
import { ElectronMediaService } from './media.ts';
import { ElectronRomService } from './roms.ts';

export interface ElectronServices extends AcornServices {
  readonly tape: AcornTapeService;
  readonly media: ElectronMediaService;
  readonly roms: ElectronRomService;
  readonly input: ElectronInputService;
  readonly probe: ElectronFrameProbe;
  readonly inspect: BbcBasicInspection;
}

export function createElectronServices(machine: ElectronMachine): ElectronServices {
  const tape = new AcornTapeService(machine.cassette, 'electron-tape.uef');
  const disks = new AcornDiskService(machine);
  const snapshots = new NativeSnapshotService(ELECTRON_STATE_SPEC, machine, () => machine.host);
  return {
    media: new ElectronMediaService(machine, disks, tape, snapshots, ELECTRON_STATE_SPEC.ext),
    roms: new ElectronRomService(machine, () => machine.host),
    tape,
    disks,
    snapshots,
    input: new ElectronInputService(machine),
    probe: new ElectronFrameProbe(machine),
    inspect: new BbcBasicInspection(machine),
    debug: new M6502DebugService(machine),
  };
}
