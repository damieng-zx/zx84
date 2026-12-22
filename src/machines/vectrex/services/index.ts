import { M6809DebugService } from '@/debug/m6809/service.ts';
import type { MachineServices } from '@/machines/machine.ts';
import type { VectrexMachine } from '../vectrex-machine.ts';
import { VectrexFrameProbe } from './frame-probe.ts';
import { VectrexInputService } from './input.ts';
import { VectrexMediaService } from './media.ts';
import { VectrexRomService } from './roms.ts';

export interface VectrexServices extends MachineServices {
  readonly media: VectrexMediaService;
  readonly roms: VectrexRomService;
  readonly tape: null;
  readonly disks: null;
  readonly snapshots: null;
  readonly input: VectrexInputService;
  readonly probe: VectrexFrameProbe;
}

export function createVectrexServices(machine: VectrexMachine): VectrexServices {
  const roms = new VectrexRomService(machine, () => machine.host);
  return {
    media: new VectrexMediaService(roms),
    roms,
    tape: null,
    disks: null,
    snapshots: null,
    input: new VectrexInputService(machine),
    probe: new VectrexFrameProbe(machine),
    debug: new M6809DebugService(machine),
  };
}
