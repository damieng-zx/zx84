/** MZ-80 FrameProbe: keyboard, sound and tape activity, and the TEXT overlay. */

import type { FrameIndicators, FrameProbe, TranscribeDriver } from '@/machines/machine.ts';
import { DRIVE_PROFILE } from '@/media/floppy/floppy-sound.ts';
import type { OcrGridName } from '@/ocr/ocr.ts';
import type { Mz80Machine } from '../mz80-machine.ts';

/** TEXT-overlay driver: video RAM is re-read every frame, so there is nothing
 *  to set up; the flag only records whether the bridge owes a deactivate. */
class Mz80TranscribeDriver implements TranscribeDriver {
  private on = false;
  constructor(private readonly m: Mz80Machine) {}

  get active(): boolean { return this.on; }
  activate(): void { this.on = true; }
  deactivate(): void { this.on = false; }

  run(): { text: string; html: string; grid: OcrGridName } {
    const result = this.m.ocrScreenStyled();
    this.m.blankTextCells(result);
    return { text: result.text, html: result.html, grid: result.grid };
  }
}

export class Mz80FrameProbe implements FrameProbe {
  readonly transcribe: Mz80TranscribeDriver;

  constructor(private readonly m: Mz80Machine) {
    this.transcribe = new Mz80TranscribeDriver(m);
  }

  sample(out: FrameIndicators): void {
    const { activity, keyboard, cassette } = this.m;
    const { deck } = cassette;
    out.keyboard = keyboard.anyPressed() && activity.keyboardReads > 0 ? 1 : 0;
    out.joystick = 0;
    out.mouse = 0;
    out.tapeIn = cassette.running ? 1 : 0;
    out.tapeLoad = cassette.running && cassette.busy ? 1 : 0;
    out.beeper = activity.soundToggled ? 1 : 0;
    out.psg = 0;
    out.videoFx = 0;
    out.disk = 0;
    out.tapeTurbo = this.m.tapeTurboActive;
    out.tapeLoaded = deck.loaded;
    out.tapePlaying = deck.playing;
    out.tapePaused = deck.paused;
    out.tapeFinished = deck.finished;
    out.tapePosition = deck.position;
    out.casBlock = -1;
    out.fastRomLoading = false;
    out.tracingActive = this.m.traceActive;
    out.mdvCount = 0;
    out.mdvMotorMask = 0;
    out.floppySlot = -1;
    out.floppyProfile = DRIVE_PROFILE.keep;
  }

  frameTick(_out: FrameIndicators): void {}

  diskImageForSlot(_slot: number): null { return null; }
}
