import type { FrameIndicators, FrameProbe, TranscribeDriver } from '@/machines/machine.ts';
import type { OcrGridName } from '@/ocr/ocr.ts';
import type { SamMachine, SamTextField } from './sam-machine.ts';
import type { SamMemory } from './memory.ts';

type SamTranscription = { text: string; html: string; grid: OcrGridName; field?: SamTextField };

/** TEXT-overlay driver: the text screen is re-read every frame, so there is
 *  nothing to set up; the flag only records whether the bridge owes a
 *  deactivate. The ink of a VDG text cell is read off the picture, so
 *  the screen is read once per frame drawn: a second read of the same frame
 *  (the bridge runs more often than the machine, on a fast monitor or while
 *  paused) would find the cells it blanked and no ink in them. */
class SamTranscribeDriver implements TranscribeDriver {
  private on = false;
  private last: SamTranscription | null = null;
  private lastFrame = -1;
  constructor(private readonly m: SamMachine<SamMemory>) {}

  get active(): boolean { return this.on; }
  activate(): void { this.on = true; this.last = null; }
  deactivate(): void { this.on = false; this.last = null; }

  run(): SamTranscription {
    const m = this.m;
    if (this.last !== null && m.framesDrawn === this.lastFrame) return this.last;
    const result = m.ocrScreenStyled();
    m.blankTextCells(result);
    this.lastFrame = m.framesDrawn;
    this.last = { text: result.text, html: result.html, grid: result.grid, field: m.textField };
    return this.last;
  }
}

export class SamFrameProbe<M extends SamMachine<SamMemory>> implements FrameProbe {
  readonly transcribe: SamTranscribeDriver;
  constructor(protected readonly machine: M) {
    this.transcribe = new SamTranscribeDriver(machine);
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
    out.disk = 0;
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
  }
}
