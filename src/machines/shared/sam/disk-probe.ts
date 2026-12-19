import type { FrameIndicators } from '@/machines/machine.ts';
import { SamFrameProbe } from '@/machines/shared/sam/frame-probe.ts';
import { DRIVE_PROFILE, fixedDrive } from '@/media/floppy/floppy-sound.ts';
import type { SamMachine } from './sam-machine.ts';
import type { SamMemory } from './memory.ts';
import type { SamDiskController } from './disks.ts';

/** External 5¼-inch drives on the cartridge controller. */
const DRIVE = fixedDrive('5.25inch');

export class SamDiskProbe<M extends SamMachine<SamMemory> & { readonly fdcPresent: boolean }> extends SamFrameProbe<M> {
  constructor(m: M, private readonly controller: SamDiskController) { super(m); }

  override sample(out: FrameIndicators): void {
    super.sample(out);
    const m = this.machine;
    out.disk = m.fdcPresent ? this.controller.accesses : 0;
    const controller = this.controller;
    const fdc = controller.fdc;
    const fitted = m.fdcPresent;
    const selected = controller.selectedDrive;
    for (let unit = 0; unit < 4; unit++) {
      if (!fitted || !controller.motorOn || unit !== selected) out.driveLed[unit] = 0;
      else if (!fdc.isExecuting) out.driveLed[unit] = 1;
      else out.driveLed[unit] = fdc.isWriting ? 3 : 2;
      out.driveTrack[unit] = fdc.getUnitTrack(unit);
      out.driveSector[unit] = fdc.isExecuting && unit === fdc.currentDrive ? fdc.currentSector : -1;
      out.driveDirty[unit] = fdc.isDirty(unit) ? 1 : 0;
    }
    if (fitted) {
      // Floppy sound follows the selected drive.
      out.floppySlot = fdc.currentDrive;
      out.floppyMotor = controller.motorOn;
      out.floppyTrack = fdc.currentTrack;
      out.floppyProfile = DRIVE();
    } else {
      out.floppySlot = -1;
      out.floppyProfile = DRIVE_PROFILE.keep;
    }
  }

  /** Decay the controller's UI latches and surface a completed format. */
  frameTick(out: FrameIndicators): void {
    const fdc = this.controller.fdc;
    fdc.tickFrame();
    if (fdc.formattedUnit >= 0) {
      out.formattedSlot = fdc.formattedUnit;
      fdc.formattedUnit = -1;
    }
  }

  diskImageForSlot(slot: number) {
    return this.machine.fdcPresent && slot < 4 ? this.controller.fdc.getDiskImage(slot) : null;
  }
}
