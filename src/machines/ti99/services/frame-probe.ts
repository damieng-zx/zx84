import type { FrameIndicators, FrameProbe, TranscribeDriver } from '@/machines/machine.ts';
import type { OcrGridName } from '@/ocr/ocr.ts';
import { sampleWdDrives, tickWdDrives } from '@/machines/shared/wd-disk-probe.ts';
import type { Ti99Machine } from '../ti99-machine.ts';

/** TEXT overlay: reads the screen, blanks the cells it read, and gives the text
 *  to draw over them. */
class Ti99TranscribeDriver implements TranscribeDriver {
  constructor(private readonly m: Ti99Machine) {}
  get active(): boolean { return this.m.screenText.active; }
  activate(): void { this.m.screenText.activate(); }
  deactivate(): void { this.m.screenText.deactivate(); }

  run(): { text: string; html: string; grid: OcrGridName } {
    const { m } = this;
    const result = m.ocrScreenStyled();
    if (result.mask.length > 0) {
      m.blankCells(result.mask, result.cols, result.rows, result.paper);
      m.display?.updateTexture(m.pixels);
    }
    return result;
  }
}

export class Ti99FrameProbe implements FrameProbe {
  readonly transcribe: TranscribeDriver;

  constructor(private readonly machine: Ti99Machine) {
    this.transcribe = new Ti99TranscribeDriver(machine);
  }

  sample(out: FrameIndicators): void {
    out.keyboard = this.machine.activity.kbdReads;
    out.joystick = this.machine.activity.joystickReads;
    out.mouse = 0;
    const { cassette } = this.machine;
    const { deck } = cassette;
    out.tapeIn = this.machine.activity.tapeReads;
    out.tapeLoad = cassette.running ? 1 : 0;
    out.beeper = 0;
    out.psg = this.machine.activity.psgWrites;
    out.videoFx = 0;
    sampleWdDrives(out, this.machine.disk, this.machine.fdcPresent);
    out.tapeTurbo = this.machine.loadingTurbo;
    out.tapeLoaded = deck.loaded;
    out.tapePlaying = deck.playing;
    out.tapePaused = !deck.playing;
    out.tapeFinished = deck.finished;
    out.tapePosition = 0;
    out.casBlock = -1;
    out.fastRomLoading = false;
    out.tracingActive = this.machine.traceActive;
    out.mdvCount = 0;
    out.mdvMotorMask = 0;
  }

  frameTick(out: FrameIndicators): void { tickWdDrives(out, this.machine.disk); }

  diskImageForSlot(slot: number) {
    return this.machine.fdcPresent && slot < 4 ? this.machine.disk.fdc.getDiskImage(slot) : null;
  }
}
