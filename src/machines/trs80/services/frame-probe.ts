/**
 * TRS-80 FrameProbe — keyboard, cassette, sound and disk activity, the
 * Expansion Interface's drives, and the TEXT overlay.
 */

import type { FrameIndicators, FrameProbe, TranscribeDriver } from '@/machines/machine.ts';
import type { OcrGridName } from '@/ocr/ocr.ts';
import { DRIVE_PROFILE, fixedDrive } from '@/media/floppy/floppy-sound.ts';
import { EI_DRIVES } from '../expansion.ts';

/** The Model I's drives were 5¼" (the 35-track Shugart SA-400 at first). */
const DRIVE = fixedDrive('5.25inch');
import type { Trs80Machine } from '../trs80-machine.ts';

/** TEXT-overlay driver: video RAM is re-read every frame, so there is nothing
 *  to set up; the flag only records whether the bridge owes a deactivate. */
class Trs80TranscribeDriver implements TranscribeDriver {
  private on = false;
  constructor(private readonly m: Trs80Machine) {}

  get active(): boolean { return this.on; }
  activate(): void { this.on = true; }
  deactivate(): void { this.on = false; }

  run(): { text: string; html: string; grid: OcrGridName } {
    const result = this.m.ocrScreenStyled();
    this.m.blankTextCells(result);
    return { text: result.text, html: result.html, grid: result.grid };
  }
}

export class Trs80FrameProbe implements FrameProbe {
  readonly transcribe: Trs80TranscribeDriver;

  constructor(private readonly m: Trs80Machine) {
    this.transcribe = new Trs80TranscribeDriver(m);
  }

  sample(out: FrameIndicators): void {
    const m = this.m;
    out.keyboard = m.keyboard.anyPressed() && m.activity.keyboardReads > 0 ? 1 : 0;
    out.joystick = 0;
    out.mouse = 0;
    out.tapeIn = m.activity.tapeReads;
    out.tapeLoad = m.activity.tapeReads;
    out.beeper = m.activity.soundToggled ? 1 : 0;
    out.psg = 0;
    out.videoFx = 0;
    out.disk = m.activity.fdcAccesses;
    out.tapeTurbo = m.tapeTurboActive;
    const deck = m.cassette.deck;
    out.tapeLoaded = deck.blocks.length > 0;
    out.tapePlaying = deck.playing;
    out.tapePaused = deck.paused;
    out.tapeFinished = deck.finished;
    out.tapePosition = deck.position;
    out.casBlock = -1;
    out.fastRomLoading = false;
    out.tracingActive = m.traceActive;
    const fdc = m.fdc;
    const fitted = m.expansion.fitted;
    for (let unit = 0; unit < EI_DRIVES; unit++) {
      if (!fitted || !fdc.motorOn || unit !== fdc.currentDrive) out.driveLed[unit] = 0;
      else if (!fdc.isExecuting) out.driveLed[unit] = 1;
      else out.driveLed[unit] = fdc.isWriting ? 3 : 2;
      out.driveTrack[unit] = fdc.getUnitTrack(unit);
      out.driveSector[unit] = fdc.isExecuting && unit === fdc.currentDrive ? fdc.currentSector : -1;
      out.driveDirty[unit] = fdc.isDirty(unit) ? 1 : 0;
    }
    out.mdvCount = 0;
    out.mdvMotorMask = 0;
    if (fitted) {
      // Floppy sound follows the selected drive.
      out.floppySlot = fdc.currentDrive;
      out.floppyMotor = fdc.motorOn;
      out.floppyTrack = fdc.currentTrack;
      out.floppyProfile = DRIVE();
    } else {
      out.floppySlot = -1;
      out.floppyProfile = DRIVE_PROFILE.keep;
    }
  }

  /** Decay the FDC's UI latches and surface a completed format. */
  frameTick(out: FrameIndicators): void {
    const fdc = this.m.fdc;
    fdc.tickFrame();
    if (fdc.formattedUnit >= 0) {
      out.formattedSlot = fdc.formattedUnit;
      fdc.formattedUnit = -1;
    }
  }

  diskImageForSlot(slot: number) {
    return this.m.expansion.fitted && slot < EI_DRIVES ? this.m.fdc.getDiskImage(slot) : null;
  }
}
