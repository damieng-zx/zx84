import type { FrameIndicators, FrameProbe } from '@/machines/machine.ts';
import type { Atari2600Machine } from '../atari2600-machine.ts';

/** The one status-bar indicator is the TIA sounding. */
export class Atari2600FrameProbe implements FrameProbe {
  constructor(private readonly machine: Atari2600Machine) {}

  sample(out: FrameIndicators): void {
    out.keyboard = 0;
    out.joystick = 0;
    out.mouse = 0;
    out.tapeIn = 0;
    out.tapeLoad = 0;
    out.beeper = 0;
    out.psg = this.machine.tia.sound.sounding ? 1 : 0;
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
