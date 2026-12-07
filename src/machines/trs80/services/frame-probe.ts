/**
 * TRS-80 FrameProbe — keyboard, cassette and sound activity, and the TEXT
 * overlay. No drives until the Expansion Interface (phase 3).
 */

import type { FrameIndicators, FrameProbe, TranscribeDriver } from '@/machines/machine.ts';
import type { OcrGridName } from '@/ocr/ocr.ts';
import { DRIVE_PROFILE } from '@/media/floppy/floppy-sound.ts';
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
    out.disk = 0;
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
    out.driveLed[0] = out.driveLed[1] = out.driveLed[2] = out.driveLed[3] = -1;
    out.mdvCount = 0;
    out.mdvMotorMask = 0;
    out.floppySlot = -1;
    out.floppyProfile = DRIVE_PROFILE.keep;
  }
}
