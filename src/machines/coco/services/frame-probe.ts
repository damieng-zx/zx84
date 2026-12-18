import type { FrameIndicators, FrameProbe } from '@/machines/machine.ts';
import type { CocoMachine } from '../coco-machine.ts';

/** Phase 1 has one status-bar indicator: the keyboard being scanned. */
export class CocoFrameProbe implements FrameProbe {
  constructor(private readonly machine: CocoMachine) {}

  /** Pure read — overwrite every channel this machine owns, allocating nothing. */
  sample(out: FrameIndicators): void {
    out.keyboard = this.machine.activity.keyboardReads;
    out.joystick = 0;
    out.mouse = 0;
    out.tapeIn = 0;
    out.tapeLoad = 0;
    out.beeper = 0;
    out.psg = 0;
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
