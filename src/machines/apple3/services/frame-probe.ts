import type { FrameIndicators, FrameProbe, TranscribeDriver } from '@/machines/machine.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { fixedDrive } from '@/media/floppy/floppy-sound.ts';
import type { Apple3Machine } from '../apple3-machine.ts';

const DRIVE = fixedDrive('5.25inch');

class Apple3TranscribeDriver implements TranscribeDriver {
  private _active = false;
  constructor(private readonly m: Apple3Machine) {}
  get active(): boolean { return this._active; }
  activate(): void { this._active = true; }
  deactivate(): void { this._active = false; }

  run() {
    const { m } = this;
    const result = m.ocrScreenStyled();
    if (result.mask.some(Boolean)) {
      m.blankCells(result.mask, result.paper, result.cols, result.rows);
      m.display?.updateTexture(m.pixels);
    }
    return { text: result.text, html: result.html, grid: result.grid, field: m.textField };
  }
}

export class Apple3FrameProbe implements FrameProbe {
  readonly transcribe: Apple3TranscribeDriver;

  constructor(private readonly machine: Apple3Machine) {
    this.transcribe = new Apple3TranscribeDriver(machine);
  }

  sample(out: FrameIndicators): void {
    const { activity, disk, traceActive } = this.machine;
    out.keyboard = activity.kbdReads;
    out.joystick = out.mouse = out.tapeIn = out.tapeLoad = out.psg = out.videoFx = 0;
    out.beeper = activity.speaker ? 1 : 0;
    out.tapeTurbo = this.machine.loadTurbo.active;
    out.tapeLoaded = out.tapePlaying = out.tapeFinished = out.fastRomLoading = false;
    out.tapePaused = true;
    out.tapePosition = 0;
    out.casBlock = -1;
    out.tracingActive = traceActive;
    out.mdvCount = out.mdvMotorMask = 0;

    const spinning = disk.motorOn;
    const active = spinning ? disk.currentDriveIndex : -1;
    out.disk = spinning ? (disk.isWriting ? 3 : 2) : 0;
    for (let unit = 0; unit < 4; unit++) {
      if (unit >= disk.fitted) { out.driveLed[unit] = -1; continue; }
      out.driveLed[unit] = active === unit ? (disk.isWriting ? 3 : 2) : disk.getDiskImage(unit) ? 1 : 0;
      out.driveTrack[unit] = disk.getUnitTrack(unit);
      out.driveSector[unit] = -1;
      out.driveDirty[unit] = disk.isDirty(unit) ? 1 : 0;
    }
    out.floppySlot = active;
    out.floppyMotor = spinning;
    out.floppyTrack = active >= 0 ? disk.getUnitTrack(active) : 0;
    out.floppyProfile = DRIVE();
  }

  frameTick(out: FrameIndicators): void { out.formattedSlot = -1; }

  diskImageForSlot(slot: number): DskImage | null {
    return slot < this.machine.disk.fitted ? this.machine.disk.getDiskImage(slot) : null;
  }
}
