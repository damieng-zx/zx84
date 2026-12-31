import { sampleConsole } from '@/machines/shared/console-probe.ts';
import type { FrameIndicators, FrameProbe } from '@/machines/machine.ts';
import type { VideopacMachine } from '../videopac-machine.ts';

/** The keyboard's scan lights the KEY indicator, and the chip's channel its own. */
export class VideopacFrameProbe implements FrameProbe {
  constructor(private readonly machine: VideopacMachine) {}

  sample(out: FrameIndicators): void {
    const { keyboard, vdc } = this.machine;
    sampleConsole(out, vdc.sound.sounding ? 1 : 0, this.machine.traceActive);
    out.keyboard = keyboard.keyReads;
    out.joystick = keyboard.stickReads;
  }
}
