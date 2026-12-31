import { sampleConsole } from '@/machines/shared/console-probe.ts';
import type { FrameIndicators, FrameProbe } from '@/machines/machine.ts';
import type { VectrexMachine } from '../vectrex-machine.ts';

/** The Vectrex's one status-bar indicator is the AY sounding. */
export class VectrexFrameProbe implements FrameProbe {
  constructor(private readonly machine: VectrexMachine) {}

  sample(out: FrameIndicators): void {
    sampleConsole(out, this.machine.psg.sounding ? 1 : 0, this.machine.traceActive);
  }
}
