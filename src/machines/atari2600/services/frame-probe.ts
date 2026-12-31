import { sampleConsole } from '@/machines/shared/console-probe.ts';
import type { FrameIndicators, FrameProbe } from '@/machines/machine.ts';
import type { Atari2600Machine } from '../atari2600-machine.ts';

/** The one status-bar indicator is the TIA sounding. */
export class Atari2600FrameProbe implements FrameProbe {
  constructor(private readonly machine: Atari2600Machine) {}

  sample(out: FrameIndicators): void {
    sampleConsole(out, this.machine.tia.sound.sounding ? 1 : 0, this.machine.traceActive);
  }
}
