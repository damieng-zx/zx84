/** Osborne 1 FrameProbe — keyboard, bell and disk activity, and the TEXT overlay. */

import type { FrameIndicators, FrameProbe, TranscribeDriver } from '@/machines/machine.ts';
import type { OcrGridName } from '@/ocr/ocr.ts';
import { fixedDrive } from '@/media/floppy/floppy-sound.ts';
import { OSB_DRIVES } from '../constants.ts';
import type { OsborneMachine } from '../osborne-machine.ts';

const DRIVE = fixedDrive('5.25inch');

/** Video RAM is re-read every frame, so there is nothing to set up. */
class OsborneTranscribeDriver implements TranscribeDriver {
  private on = false;
  constructor(private readonly m: OsborneMachine) {}

  get active(): boolean { return this.on; }
  activate(): void { this.on = true; }
  deactivate(): void { this.on = false; }

  run(): { text: string; html: string; grid: OcrGridName } {
    const result = this.m.ocrScreenStyled();
    this.m.blankTextCells(result);
    return { text: result.text, html: result.html, grid: result.grid };
  }
}

export class OsborneFrameProbe implements FrameProbe {
  readonly transcribe: OsborneTranscribeDriver;

  constructor(private readonly m: OsborneMachine) { this.transcribe = new OsborneTranscribeDriver(m); }

  sample(out: FrameIndicators): void {
    const m = this.m;
    out.keyboard = m.keyboard.anyPressed() && m.activity.keyboardReads > 0 ? 1 : 0;
    out.joystick = 0;
    out.mouse = 0;
    out.tapeIn = 0;
    out.tapeLoad = 0;
    out.beeper = m.activity.bell ? 1 : 0;
    out.psg = 0;
    out.videoFx = 0;
    out.disk = m.activity.fdcAccesses;
    out.tapeTurbo = false;
    out.tapeLoaded = false;
    out.tapePlaying = false;
    out.tapePaused = false;
    out.tapeFinished = false;
    out.tapePosition = 0;
    out.casBlock = -1;
    out.fastRomLoading = false;
    out.tracingActive = m.traceActive;
    const fdc = m.fdc;
    for (let unit = 0; unit < OSB_DRIVES; unit++) {
      const selected = fdc.driveSelected && unit === fdc.currentDrive;
      if (!fdc.motorOn || !selected) out.driveLed[unit] = 0;
      else if (!fdc.isExecuting) out.driveLed[unit] = 1;
      else out.driveLed[unit] = fdc.isWriting ? 3 : 2;
      out.driveTrack[unit] = fdc.getUnitTrack(unit);
      out.driveSector[unit] = fdc.isExecuting && selected ? fdc.currentSector : -1;
      out.driveDirty[unit] = fdc.isDirty(unit) ? 1 : 0;
    }
    out.mdvCount = 0;
    out.mdvMotorMask = 0;
    out.floppySlot = fdc.currentDrive;
    out.floppyMotor = fdc.motorOn;
    out.floppyTrack = fdc.currentTrack;
    out.floppyProfile = DRIVE();
  }

  /** Decay the controller's activity latches and report a completed format. */
  frameTick(out: FrameIndicators): void {
    const fdc = this.m.fdc;
    fdc.tickFrame();
    if (fdc.formattedUnit >= 0) {
      out.formattedSlot = fdc.formattedUnit;
      fdc.formattedUnit = -1;
    }
  }

  diskImageForSlot(slot: number) { return slot < OSB_DRIVES ? this.m.fdc.getDiskImage(slot) : null; }
}
