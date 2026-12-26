/**
 * Nc100FrameProbe — the status bar's view of the NC100.
 */

import type { FrameIndicators, FrameProbe } from '@/machines/machine.ts';
import type { Nc100Machine } from '../nc100-machine.ts';

export class Nc100FrameProbe implements FrameProbe {
  constructor(private readonly machine: Nc100Machine) {}

  /** Pure read — overwrite every channel this machine owns, allocating nothing. */
  sample(out: FrameIndicators): void {
    const m = this.machine;
    out.keyboard = m.activity.kbdReads;
    out.joystick = 0;
    out.mouse = 0;
    out.tapeIn = 0;
    out.tapeLoad = 0;
    out.beeper = m.asic.beeper.audible ? 1 : 0;
    out.psg = 0;
    out.videoFx = 0;
    out.disk = 0;
    out.tapeTurbo = false;
    out.tapeLoaded = false;
    out.tapePlaying = false;
    out.tapePaused = true;
    out.tapeFinished = false;
    out.tapePosition = 0;
    out.casBlock = -1;
    out.fastRomLoading = false;
    out.tracingActive = m.traceActive;
    out.mdvCount = 0;
    out.mdvMotorMask = 0;
    out.floppySlot = -1;
  }
}
