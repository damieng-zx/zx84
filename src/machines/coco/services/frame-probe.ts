import type { FrameIndicators } from '@/machines/machine.ts';
import { SamFrameProbe } from '@/machines/shared/sam/frame-probe.ts';
import { DRIVE_PROFILE, fixedDrive } from '@/media/floppy/floppy-sound.ts';
import { COCO_DRIVES } from '../fd500.ts';
import type { CocoMachine } from '../coco-machine.ts';

/** The FD-500's drives were 5¼" (35-track, single sided). */
const DRIVE = fixedDrive('5.25inch');

export class CocoFrameProbe extends SamFrameProbe<CocoMachine> {
  override sample(out: FrameIndicators): void {
    super.sample(out);
    const m = this.machine;
    out.disk = m.fdcPresent ? m.fd500.accesses : 0;
    const { fd500 } = m;
    const fdc = fd500.fdc;
    const fitted = m.fdcPresent;
    const selected = fd500.selectedDrive;
    for (let unit = 0; unit < COCO_DRIVES; unit++) {
      if (!fitted || !fd500.motorOn || unit !== selected) out.driveLed[unit] = 0;
      else if (!fdc.isExecuting) out.driveLed[unit] = 1;
      else out.driveLed[unit] = fdc.isWriting ? 3 : 2;
      out.driveTrack[unit] = fdc.getUnitTrack(unit);
      out.driveSector[unit] = fdc.isExecuting && unit === fdc.currentDrive ? fdc.currentSector : -1;
      out.driveDirty[unit] = fdc.isDirty(unit) ? 1 : 0;
    }
    if (fitted) {
      // Floppy sound follows the selected drive.
      out.floppySlot = fdc.currentDrive;
      out.floppyMotor = fd500.motorOn;
      out.floppyTrack = fdc.currentTrack;
      out.floppyProfile = DRIVE();
    } else {
      out.floppySlot = -1;
      out.floppyProfile = DRIVE_PROFILE.keep;
    }
  }

  /** Decay the controller's UI latches and surface a completed format. */
  frameTick(out: FrameIndicators): void {
    const fdc = this.machine.fd500.fdc;
    fdc.tickFrame();
    if (fdc.formattedUnit >= 0) {
      out.formattedSlot = fdc.formattedUnit;
      fdc.formattedUnit = -1;
    }
  }

  diskImageForSlot(slot: number) {
    return this.machine.fdcPresent && slot < COCO_DRIVES ? this.machine.fd500.fdc.getDiskImage(slot) : null;
  }
}
