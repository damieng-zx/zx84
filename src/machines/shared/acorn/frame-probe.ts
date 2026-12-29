/**
 * What the BBC Micro and the Electron show the shell each frame: the keyboard,
 * tape and drive lights, the drive-sound feed, and the TEXT overlay's driver.
 * Only the sound light differs, and the machine writes that one itself.
 */

import type {
  FrameIndicators, FrameProbe, TranscribeDriver,
} from '@/machines/machine.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type { CassetteDrive } from '@/machines/shared/cassette-drive.ts';
import type { DriveSound } from '@/media/floppy/floppy-sound.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import type { OcrResult } from '@/ocr/ocr.ts';
import type { AcornDiscController } from './disc-controller.ts';
import type { AcornTextLayout } from './text-layout.ts';

/** What of the machine the TEXT overlay needs. */
interface AcornTranscribeMachine {
  ocrScreenStyled(): OcrResult;
  blankCells(mask: boolean[], cols: number, rows: number, paper?: number[]): void;
  textLayout(): AcornTextLayout;
  readonly display: IScreenRenderer | null;
  readonly pixels: Uint8Array;
}

/** What of the machine the lights show. */
export interface AcornProbeMachine extends AcornTranscribeMachine {
  /** `reads`: times the program looked at the keyboard this frame. */
  readonly keyboard: { reads: number };
  readonly cassette: CassetteDrive;
  readonly disc: AcornDiscController | null;
  readonly traceActive: boolean;
}

class AcornTranscribeDriver implements TranscribeDriver {
  private on = false;
  constructor(private readonly m: AcornTranscribeMachine) {}
  get active(): boolean { return this.on; }
  activate(): void { this.on = true; }
  deactivate(): void { this.on = false; }
  run() {
    const m = this.m;
    const result = m.ocrScreenStyled();
    if (result.mask.length > 0) {
      m.blankCells(result.mask, result.cols, result.rows, result.paper);
      if (m.display) m.display.updateTexture(m.pixels);
    }
    // The grid fills the mode's text window (Mode 7's centred teletext box, or
    // the bitmap modes' rows), not the whole bordered buffer, so the overlay is
    // anchored to that box.
    const g = m.textLayout();
    return {
      text: result.text, html: result.html, grid: result.grid,
      field: { x: g.x, y: g.y, width: g.cols * g.cellW, height: g.rows * g.cellH },
    };
  }
}

export abstract class AcornFrameProbe<M extends AcornProbeMachine> implements FrameProbe {
  readonly transcribe: TranscribeDriver;

  /** `driveSound`: the kind of drive the machine's disc interface came with. */
  constructor(protected readonly machine: M, private readonly driveSound: DriveSound) {
    this.transcribe = new AcornTranscribeDriver(machine);
  }

  /** Write `beeper` and `psg`: what made sound this frame. */
  protected abstract sampleSound(out: FrameIndicators): void;

  /** Pure read — overwrite every channel this machine owns so no stale value
   *  from a previous frame leaks through. Allocates nothing. */
  sample(out: FrameIndicators): void {
    const m = this.machine;
    const cass = m.cassette;
    out.keyboard = m.keyboard.reads;
    out.joystick = 0;
    out.mouse = 0;
    out.tapeIn = 0;
    out.tapeLoad = cass.running ? 1 : 0;
    this.sampleSound(out);
    out.videoFx = 0;
    out.tapeTurbo = cass.turboActive;
    out.tapeLoaded = cass.loaded;
    out.tapePlaying = cass.deck.playing;
    out.tapePaused = cass.userPaused;
    out.tapeFinished = cass.deck.finished;
    out.tapePosition = cass.deck.position;
    out.casBlock = -1;
    out.fastRomLoading = false;
    out.tracingActive = m.traceActive;
    out.mdvCount = 0;
    out.mdvMotorMask = 0;

    const disc = m.disc;
    const motor = disc !== null && disc.motorOn;
    out.disk = disc && motor ? (disc.isExecuting ? 2 : 1) : 0;
    const active = disc ? disc.currentDrive : -1;
    for (let unit = 0; unit < 2; unit++) {
      if (!disc) { out.driveLed[unit] = -1; continue; }
      if (!motor || unit !== active) out.driveLed[unit] = 0;
      else out.driveLed[unit] = disc.isExecuting ? (disc.isWriting ? 3 : 2) : 1;
      out.driveTrack[unit] = disc.getUnitTrack(unit);
      out.driveSector[unit] = disc.isExecuting && unit === active ? disc.currentSector : -1;
      out.driveDirty[unit] = disc.isDirty(unit) ? 1 : 0;
    }
    out.driveLed[2] = out.driveLed[3] = -1;
    out.floppySlot = active < 2 ? active : -1;
    out.floppyMotor = motor;
    out.floppyTrack = disc ? disc.currentTrack : 0;
    out.floppyProfile = this.driveSound();
  }

  frameTick(out: FrameIndicators): void {
    this.machine.keyboard.reads = 0;
    const disc = this.machine.disc;
    if (disc && disc.formattedUnit >= 0) {
      out.formattedSlot = disc.formattedUnit;
      disc.formattedUnit = -1;
    }
  }

  /** The disc in a Drive-pane slot (post-format refresh). */
  diskImageForSlot(slot: number): DskImage | null {
    return slot < 2 ? this.machine.disc?.getDiskImage(slot) ?? null : null;
  }
}
