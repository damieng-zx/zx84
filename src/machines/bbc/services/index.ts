import { M6502DebugService } from '@/debug/m6502/service.ts';
import { AcornDiskService } from '@/machines/shared/acorn/disk-service.ts';
import { BbcBasicInspection } from '@/machines/shared/acorn/inspect.ts';
import type { AcornServices } from '@/machines/shared/acorn/services.ts';
import { AcornTapeService } from '@/machines/shared/acorn-tape-service.ts';
import { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import type { BbcMachine } from '../bbc-machine.ts';
import { BBC_STATE_SPEC } from '../snapshots/bbc-state.ts';
import { BbcFrameProbe } from './frame-probe.ts';
import { BbcInputService } from './input.ts';
import { BbcMediaService } from './media.ts';
import { BbcRomService } from './roms.ts';

export interface BbcServices extends AcornServices {
  readonly media: BbcMediaService;
  readonly roms: BbcRomService;
  readonly input: BbcInputService;
  readonly probe: BbcFrameProbe;
  readonly inspect: BbcBasicInspection;
}

export function createBbcServices(machine: BbcMachine): BbcServices {
  const tape = machine.compact ? null : new AcornTapeService(machine.cassette, 'bbc-tape.uef');
  const disks = new AcornDiskService(machine);
  const snapshots = new NativeSnapshotService(BBC_STATE_SPEC, machine, () => machine.host);
  return {
    media: new BbcMediaService(machine, disks, tape, snapshots, BBC_STATE_SPEC.ext),
    roms: new BbcRomService(machine, () => machine.host),
    tape,
    disks,
    snapshots,
    input: new BbcInputService(machine),
    probe: new BbcFrameProbe(machine),
    inspect: new BbcBasicInspection(machine),
    debug: new M6502DebugService(machine),
  };
}
