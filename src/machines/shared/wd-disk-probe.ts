import type { FrameIndicators } from '@/machines/machine.ts';
import type { WdDiskController } from '@/machines/shared/wd-disk-service.ts';
import { DRIVE_PROFILE, fixedDrive } from '@/media/floppy/floppy-sound.ts';

/** External 5¼-inch drives on an add-on controller. */
const DRIVE = fixedDrive('5.25inch');
const UNITS = 4;

/** What the drive lights, the Drives pane and the drive sound are told. */
export function sampleWdDrives(out: FrameIndicators, controller: WdDiskController, fitted: boolean): void {
  const { fdc, selectedDrive: selected } = controller;
  out.disk = fitted ? controller.accesses : 0;
  for (let unit = 0; unit < UNITS; unit++) {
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
export function tickWdDrives(out: FrameIndicators, { fdc }: WdDiskController): void {
  fdc.tickFrame();
  if (fdc.formattedUnit < 0) return;
  out.formattedSlot = fdc.formattedUnit;
  fdc.formattedUnit = -1;
}
