/**
 * Nc100FrameProbe — the status bar's view of the NC100 and NC200.
 */

import type { FrameIndicators, FrameProbe, TranscribeDriver } from '@/machines/machine.ts';
import type { OcrGridName } from '@/ocr/ocr.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { fixedDrive } from '@/media/floppy/floppy-sound.ts';
import type { Nc100Machine } from '../nc100-machine.ts';

const DRIVE = fixedDrive('3.5inch');

/** TEXT-overlay driver. The screen is read afresh from RAM each time, so the
 *  flag only records whether the picture has to be put back. */
class Nc100TranscribeDriver implements TranscribeDriver {
  private on = false;
  constructor(private readonly m: Nc100Machine) {}

  get active(): boolean { return this.on; }
  activate(): void { this.on = true; }

  deactivate(): void {
    this.on = false;
    this.m.drawScreen();
  }

  run(): { text: string; html: string; grid: OcrGridName } { return this.m.transcribe(); }
}

export class Nc100FrameProbe implements FrameProbe {
  readonly transcribe: Nc100TranscribeDriver;

  constructor(private readonly machine: Nc100Machine) {
    this.transcribe = new Nc100TranscribeDriver(machine);
  }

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
    out.disk = m.activity.fdcAccesses;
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
    this.sampleDrive(out);
  }

  private sampleDrive(out: FrameIndicators): void {
    const { fdc, board } = this.machine;
    out.driveLed.fill(-1);
    out.floppySlot = -1;
    if (!board.floppy) return;
    const { motorOn } = fdc;
    out.driveLed[0] = !motorOn ? 0 : fdc.isWriting ? 3 : fdc.isExecuting ? 2 : 1;
    out.driveTrack[0] = fdc.getUnitTrack(0);
    out.driveSector[0] = fdc.currentSector;
    out.driveDirty[0] = fdc.isDirty(0) ? 1 : 0;
    out.floppySlot = motorOn ? 0 : -1;
    out.floppyMotor = motorOn;
    out.floppyTrack = fdc.getUnitTrack(0);
    out.floppyProfile = DRIVE();
  }

  frameTick(): void { this.machine.fdc.tickFrame(); }

  diskImageForSlot(slot: number): DskImage | null {
    return slot === 0 && this.machine.board.floppy ? this.machine.fdc.getDiskImage(0) : null;
  }
}
