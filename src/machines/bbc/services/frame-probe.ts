import { fixedDrive } from '@/media/floppy/floppy-sound.ts';
import type { FrameIndicators } from '@/machines/machine.ts';
import { AcornFrameProbe } from '@/machines/shared/acorn/frame-probe.ts';
import type { BbcMachine } from '../bbc-machine.ts';

export class BbcFrameProbe extends AcornFrameProbe<BbcMachine> {
  /** BBC DFS drives are 5.25" 40/80-track units (Acorn's standard upgrade). */
  constructor(machine: BbcMachine) { super(machine, fixedDrive('5.25inch')); }

  protected sampleSound(out: FrameIndicators): void {
    out.beeper = 0;
    out.psg = this.machine.activity.psgWrites;
  }
}
