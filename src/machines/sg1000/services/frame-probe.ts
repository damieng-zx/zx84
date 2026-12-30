/**
 * SG-1000 / SC-3000 FrameProbe: keyboard, joystick, sound and tape activity for
 * the status bar, plus the TEXT overlay driver.
 */

import type { FrameIndicators, FrameProbe, TranscribeDriver } from '@/machines/machine.ts';
import type { OcrGridName } from '@/ocr/ocr.ts';
import { DRIVE_PROFILE, fixedDrive } from '@/media/floppy/floppy-sound.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import type { Sg1000Machine } from '../sg1000-machine.ts';

const DRIVE = fixedDrive('3inch');

/** TEXT-overlay driver: reads the VDP's name table, blanks the matched cells
 *  and returns the text to draw over them. */
class Sg1000TranscribeDriver implements TranscribeDriver {
  constructor(private readonly m: Sg1000Machine) {}
  get active(): boolean { return this.m.screenText.active; }
  activate(): void { this.m.screenText.activate(); }
  deactivate(): void { this.m.screenText.deactivate(); }
  run(): { text: string; html: string; grid: OcrGridName } {
    const m = this.m;
    const result = m.ocrScreenStyled();
    if (result.mask.length > 0) {
      m.blankCells(result.mask, result.cols, result.rows, result.paper);
      m.display?.updateTexture(m.pixels);
    }
    return result;
  }
}

export class Sg1000FrameProbe implements FrameProbe {
  readonly transcribe: Sg1000TranscribeDriver;

  constructor(private readonly m: Sg1000Machine) {
    this.transcribe = new Sg1000TranscribeDriver(m);
  }

  sample(out: FrameIndicators): void {
    const m = this.m;
    const tape = m.tape;
    const moving = m.cassette.running && tape.loaded && !tape.finished;

    out.keyboard = m.activity.kbdReads;
    out.joystick = m.activity.joyReads;
    out.mouse = 0;
    out.tapeIn = moving ? 1 : 0;
    out.tapeLoad = moving ? 1 : 0;
    out.beeper = 0;
    out.psg = m.activity.psgWrites;
    out.videoFx = 0;
    out.disk = m.sf7000.accesses;
    out.tapeTurbo = m.cassette.turboActive;

    out.tapeLoaded = tape.loaded;
    out.tapePlaying = tape.playing;
    out.tapePaused = tape.paused;
    out.tapeFinished = tape.finished;
    out.tapePosition = tape.position;
    out.casBlock = -1;
    out.fastRomLoading = false;
    out.tracingActive = m.traceActive;

    out.driveLed[0] = out.driveLed[1] = out.driveLed[2] = out.driveLed[3] = -1;
    out.mdvCount = 0;
    out.mdvMotorMask = 0;
    if (!m.sf7000.fitted) {
      out.floppySlot = -1;
      out.floppyProfile = DRIVE_PROFILE.keep;
      return;
    }
    const { fdc, motorOn } = m.sf7000;
    out.driveLed[0] = !motorOn ? 0 : fdc.isWriting ? 3 : fdc.isExecuting ? 2 : 1;
    out.driveTrack[0] = fdc.getUnitTrack(0);
    out.driveSector[0] = fdc.currentSector;
    out.driveDirty[0] = fdc.isDirty(0) ? 1 : 0;
    out.floppySlot = motorOn ? 0 : -1;
    out.floppyMotor = motorOn;
    out.floppyTrack = fdc.getUnitTrack(0);
    out.floppyProfile = DRIVE();
  }

  frameTick(): void { this.m.sf7000.fdc.tickFrame(); }

  diskImageForSlot(slot: number): DskImage | null {
    return slot === 0 && this.m.sf7000.fitted ? this.m.sf7000.fdc.getDiskImage(0) : null;
  }
}
