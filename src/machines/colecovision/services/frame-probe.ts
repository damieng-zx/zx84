/**
 * Colecovision FrameProbe — PSG write and controller-read activity for the
 * status bar, plus the TEXT overlay driver. The console has no tape transport,
 * drives or keyboard matrix — those channels stay absent, and the memory map
 * is fixed.
 */

import type { FrameIndicators, FrameProbe, TranscribeDriver } from '@/machines/machine.ts';
import type { OcrGridName } from '@/ocr/ocr.ts';
import { DRIVE_PROFILE } from '@/media/floppy/floppy-sound.ts';
import type { ColecovisionMachine } from '@/machines/colecovision/colecovision-machine.ts';

/** TEXT-overlay driver: OCRs the VDP screen, blanks the matched cells, and
 *  returns the crisp text/HTML. */
class ColecovisionTranscribeDriver implements TranscribeDriver {
  constructor(private readonly m: ColecovisionMachine) {}
  get active(): boolean { return this.m.screenText.active; }
  activate(): void { this.m.screenText.activate(); }
  deactivate(): void { this.m.screenText.deactivate(); }
  run(): { text: string; html: string; grid: OcrGridName } {
    const m = this.m;
    const result = m.ocrScreenStyled();
    if (result.mask.length > 0) {
      m.blankCells(result.mask, result.cols, result.rows, result.paper);
      if (m.display) m.display.updateTexture(m.pixels);
    }
    return result;
  }
}

export class ColecovisionFrameProbe implements FrameProbe {
  readonly transcribe: ColecovisionTranscribeDriver;

  constructor(private readonly m: ColecovisionMachine) {
    this.transcribe = new ColecovisionTranscribeDriver(m);
  }

  sample(out: FrameIndicators): void {
    const a = this.m.activity;

    out.keyboard = 0;
    out.joystick = a.joyReads;
    out.mouse = 0;
    out.tapeIn = 0;
    out.tapeLoad = 0;
    out.beeper = 0;
    out.psg = a.psgWrites;
    out.videoFx = 0;
    out.disk = 0;
    out.tapeTurbo = false;

    out.tapeLoaded = false;
    out.tapePlaying = false;
    out.tapePaused = true;
    out.tapeFinished = false;
    out.tapePosition = 0;
    out.casBlock = -1;
    out.fastRomLoading = false;
    out.tracingActive = this.m.traceActive;

    out.driveLed[0] = out.driveLed[1] = out.driveLed[2] = out.driveLed[3] = -1;
    out.mdvCount = 0;
    out.mdvMotorMask = 0;
    out.floppySlot = -1;
    out.floppyProfile = DRIVE_PROFILE.keep;
  }
}
