import type { DskImage } from '@/media/floppy/disk-image.ts';
import type { FrameIndicators, FrameProbe, TranscribeDriver } from '@/machines/machine.ts';
import { fixedDrive } from '@/media/floppy/floppy-sound.ts';
import { DISK_DRIVES } from '../cd90-640.ts';
import type { ThomsonMachine } from '../thomson-machine.ts';

/** The CD 90-640 came with 5.25" drives. */
const DRIVE_SOUND = fixedDrive('5.25inch');

/** TEXT-overlay driver: the screen is read again every frame, so there is
 *  nothing to set up. The text screen is the whole picture, so it needs no field. */
class ThomsonTranscribeDriver implements TranscribeDriver {
  private on = false;
  constructor(private readonly machine: ThomsonMachine) {}

  get active(): boolean { return this.on; }
  activate(): void { this.on = true; }
  deactivate(): void { this.on = false; }

  run() {
    const m = this.machine;
    const result = m.ocrScreenStyled();
    if (result.mask.some(Boolean)) {
      m.blankCells(result);
      m.display?.updateTexture(m.pixels);
    }
    return { text: result.text, html: result.html, grid: result.grid };
  }
}

export class ThomsonFrameProbe implements FrameProbe {
  readonly transcribe: ThomsonTranscribeDriver;

  constructor(private readonly machine: ThomsonMachine) {
    this.transcribe = new ThomsonTranscribeDriver(machine);
  }

  sample(out: FrameIndicators): void {
    const m = this.machine;
    out.keyboard = m.activity.keyboardReads;
    out.beeper = m.activity.buzzerEdges;
    out.joystick = m.activity.joystickReads;
    out.mouse = 0;
    const { cassette, cassette: { deck } } = m;
    out.tapeIn = out.tapeLoad = cassette.running ? 1 : 0;
    out.psg = 0;
    out.videoFx = 0;
    out.tapeTurbo = cassette.turboActive;
    out.tapeLoaded = deck.blocks.length > 0;
    out.tapePlaying = deck.playing;
    out.tapePaused = deck.paused;
    out.tapeFinished = deck.finished;
    out.tapePosition = deck.position;
    out.casBlock = -1;
    out.fastRomLoading = m.activity.fastTapeReads > 0;
    out.tracingActive = m.traceActive;
    out.mdvCount = 0;
    out.mdvMotorMask = 0;
    const { disk, disk: { fdc } } = m;
    const turning = disk.present && fdc.motorOn ? disk.drive : -1;
    out.disk = disk.present ? disk.accesses : 0;
    for (let unit = 0; unit < DISK_DRIVES; unit++) {
      const busy = unit === turning && fdc.transferring;
      out.driveLed[unit] = unit !== turning ? 0 : !busy ? 1 : fdc.writing ? 3 : 2;
      out.driveTrack[unit] = fdc.getUnitTrack(unit);
      out.driveSector[unit] = busy ? fdc.sector : -1;
      out.driveDirty[unit] = fdc.isDirty(unit) ? 1 : 0;
    }
    out.floppySlot = disk.present ? Math.max(0, disk.drive) : -1;
    out.floppyMotor = turning >= 0;
    out.floppyTrack = fdc.track;
    out.floppyProfile = DRIVE_SOUND();
  }

  /** A disk that has been formatted has its details read again. */
  frameTick(out: FrameIndicators): void {
    const unit = this.machine.disk.fdc.takeFormattedUnit();
    if (unit >= 0) out.formattedSlot = unit;
  }

  diskImageForSlot(slot: number): DskImage | null {
    const { disk } = this.machine;
    return disk.present && slot < DISK_DRIVES ? disk.fdc.getDiskImage(slot) : null;
  }
}
