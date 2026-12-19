import type { FrameIndicators, FrameProbe } from '@/machines/machine.ts';
import { DRIVE_PROFILE, fixedDrive } from '@/media/floppy/floppy-sound.ts';
import { COCO_DRIVES } from '../fd500.ts';
import type { CocoMachine } from '../coco-machine.ts';

/** The FD-500's drives were 5¼" (35-track, single sided). */
const DRIVE = fixedDrive('5.25inch');

/** The keyboard being scanned, and the disk controller's drives. */
export class CocoFrameProbe implements FrameProbe {
  constructor(private readonly machine: CocoMachine) {}

  /** Pure read — overwrite every channel this machine owns, allocating nothing. */
  sample(out: FrameIndicators): void {
    const m = this.machine;
    out.keyboard = m.activity.keyboardReads;
    out.joystick = 0;
    out.mouse = 0;
    out.tapeIn = 0;
    out.tapeLoad = 0;
    out.beeper = 0;
    out.psg = 0;
    out.videoFx = 0;
    out.disk = m.fdcPresent ? m.fd500.accesses : 0;
    out.tapeTurbo = false;
    out.tapeLoaded = false;
    out.tapePlaying = false;
    out.tapePaused = false;
    out.tapeFinished = false;
    out.tapePosition = 0;
    out.casBlock = -1;
    out.fastRomLoading = false;
    out.tracingActive = m.traceActive;
    out.mdvCount = 0;
    out.mdvMotorMask = 0;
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
