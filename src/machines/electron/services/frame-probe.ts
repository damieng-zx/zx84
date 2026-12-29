import { DRIVE_PROFILE } from '@/media/floppy/floppy-sound.ts';
import type { FrameIndicators } from '@/machines/machine.ts';
import { AcornFrameProbe } from '@/machines/shared/acorn/frame-probe.ts';
import type { ElectronMachine } from '../electron-machine.ts';

export class ElectronFrameProbe extends AcornFrameProbe<ElectronMachine> {
  /** The drive sounds follow the Drives pane's own choice. */
  constructor(machine: ElectronMachine) { super(machine, () => DRIVE_PROFILE.keep); }

  protected sampleSound(out: FrameIndicators): void {
    out.beeper = this.machine.activity.beeperToggles > 5 ? 1 : 0;
    out.psg = 0;
  }
}
