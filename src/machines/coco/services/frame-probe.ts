import type { FrameIndicators, FrameProbe, TranscribeDriver } from '@/machines/machine.ts';
import type { OcrGridName } from '@/ocr/ocr.ts';
import { DRIVE_PROFILE, fixedDrive } from '@/media/floppy/floppy-sound.ts';
import { COCO_DRIVES } from '../fd500.ts';
import type { CocoMachine, CocoTextField } from '../coco-machine.ts';

/** The FD-500's drives were 5¼" (35-track, single sided). */
const DRIVE = fixedDrive('5.25inch');

type CocoTranscription = { text: string; html: string; grid: OcrGridName; field?: CocoTextField };

/** TEXT-overlay driver: the text screen is re-read every frame, so there is
 *  nothing to set up; the flag only records whether the bridge owes a
 *  deactivate. The ink of a CoCo 1/2 mode cell is read off the picture, so
 *  the screen is read once per frame drawn: a second read of the same frame
 *  (the bridge runs more often than the machine, on a fast monitor or while
 *  paused) would find the cells it blanked and no ink in them. */
class CocoTranscribeDriver implements TranscribeDriver {
  private on = false;
  private last: CocoTranscription | null = null;
  private lastFrame = -1;
  constructor(private readonly m: CocoMachine) {}

  get active(): boolean { return this.on; }
  activate(): void { this.on = true; this.last = null; }
  deactivate(): void { this.on = false; this.last = null; }

  run(): CocoTranscription {
    const m = this.m;
    if (this.last !== null && m.framesDrawn === this.lastFrame) return this.last;
    const result = m.ocrScreenStyled();
    m.blankTextCells(result);
    this.lastFrame = m.framesDrawn;
    this.last = { text: result.text, html: result.html, grid: result.grid, field: m.textField };
    return this.last;
  }
}

/** The keyboard being scanned, the cassette deck, the disk controller's
 *  drives, and the TEXT overlay. */
export class CocoFrameProbe implements FrameProbe {
  readonly transcribe: CocoTranscribeDriver;

  constructor(private readonly machine: CocoMachine) {
    this.transcribe = new CocoTranscribeDriver(machine);
  }

  /** Pure read — overwrite every channel this machine owns, allocating nothing. */
  sample(out: FrameIndicators): void {
    const m = this.machine;
    out.keyboard = m.activity.keyboardReads;
    out.joystick = 0;
    out.mouse = 0;
    const running = m.cassette.running ? 1 : 0;
    out.tapeIn = running;
    out.tapeLoad = running;
    out.beeper = 0;
    out.psg = 0;
    out.videoFx = 0;
    out.disk = m.fdcPresent ? m.fd500.accesses : 0;
    out.tapeTurbo = m.cassette.turboActive;
    const deck = m.cassette.deck;
    out.tapeLoaded = deck.blocks.length > 0;
    out.tapePlaying = deck.playing;
    out.tapePaused = deck.paused;
    out.tapeFinished = deck.finished;
    out.tapePosition = deck.position;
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
