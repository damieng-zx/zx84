import type { FrameIndicators, FrameProbe } from '@/machines/machine.ts';
import type { VideopacMachine } from '../videopac-machine.ts';

/** The keyboard's scan lights the KEY indicator, and the chip's channel its own. */
export class VideopacFrameProbe implements FrameProbe {
  constructor(private readonly machine: VideopacMachine) {}

  sample(out: FrameIndicators): void {
    const { keyboard, vdc } = this.machine;
    out.keyboard = keyboard.keyReads;
    out.joystick = keyboard.stickReads;
    keyboard.keyReads = keyboard.stickReads = 0;
    out.mouse = 0;
    out.tapeIn = 0;
    out.tapeLoad = 0;
    out.beeper = 0;
    out.psg = vdc.sound.sounding ? 1 : 0;
    out.videoFx = 0;
    out.disk = 0;
    out.tapeTurbo = false;
    out.tapeLoaded = false;
    out.tapePlaying = false;
    out.tapePaused = false;
    out.tapeFinished = false;
    out.tapePosition = 0;
    out.casBlock = -1;
    out.fastRomLoading = false;
    out.tracingActive = this.machine.traceActive;
    out.mdvCount = 0;
    out.mdvMotorMask = 0;
  }
}
