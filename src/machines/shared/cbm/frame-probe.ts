/**
 * What the Commodore machines show the shell each frame, and the TEXT overlay
 * driver they share: read the
 * character screen as styled text, blank what was read in the machine's
 * framebuffer, and hand the overlay strings back. The machine supplies its
 * own OCR, blanking and display; this only sequences them.
 */

import type { OcrGridName } from '@/ocr/ocr.ts';
import type { FrameIndicators, FrameProbe, TranscribeDriver } from '@/machines/machine.ts';
import type { TapeDeck } from '@/media/tape/tap.ts';
import type { CbmDriveUnit } from './drive/drive-unit.ts';
import { sampleCbmDrives } from './drive-services.ts';

/** What a Commodore machine contributes to the shared TEXT overlay: its own
 *  OCR engine (per machine — the VIC-II, VDC and TED screens differ), the
 *  blanking that matches it, and the display to re-upload to. */
export interface CbmTranscribeMachine {
  /** Read the character screen as styled text, with the blanking mask. */
  ocrScreenStyled(): {
    text: string;
    html: string;
    grid: OcrGridName;
    mask: boolean[];
    paper: number[];
  };
  /** Blank the read cells to their background colour. */
  blankCells(mask: boolean[], paper: number[]): void;
  /** Re-upload the framebuffer after blanking. */
  readonly display: { updateTexture(pixels: Uint8Array): void } | null;
  readonly pixels: Uint8Array;
  /** Where the transcribed text sits, in buffer pixels. */
  readonly textField: { x: number; y: number; width: number; height: number };
}

/** TEXT overlay: read the character screen, then blank what it read. */
export class CbmTranscribeDriver implements TranscribeDriver {
  private _active = false;
  constructor(private readonly m: CbmTranscribeMachine) {}
  get active(): boolean { return this._active; }
  activate(): void { this._active = true; }
  deactivate(): void { this._active = false; }
  run(): {
    text: string; html: string; grid: OcrGridName;
    field: { x: number; y: number; width: number; height: number };
  } {
    const m = this.m;
    const result = m.ocrScreenStyled();
    if (result.mask.some(Boolean)) {
      m.blankCells(result.mask, result.paper);
      m.display?.updateTexture(m.pixels);
    }
    return { text: result.text, html: result.html, grid: result.grid, field: m.textField };
  }
}

/** What of a machine the status bar shows. */
export interface CbmProbeMachine extends CbmTranscribeMachine {
  readonly activity: {
    readonly kbdReads: number; readonly joyReads: number;
    readonly soundWrites: number; readonly tapeEdges: number;
  };
  readonly tape: TapeDeck;
  readonly tapeTurboActive: boolean;
  readonly traceActive: boolean;
  readonly drives: readonly CbmDriveUnit[];
}

/** The status bar's view of a Commodore: activity counters, tape transport and
 *  drive telemetry. The Memory pane's banking view and the BASIC panes live in
 *  each machine's `inspect.ts` (on demand, may allocate). */
export class CbmFrameProbe<M extends CbmProbeMachine> implements FrameProbe {
  readonly transcribe: TranscribeDriver;

  constructor(protected readonly m: M) {
    this.transcribe = new CbmTranscribeDriver(m);
  }

  sample(out: FrameIndicators): void {
    const m = this.m;
    out.keyboard = m.activity.kbdReads;
    out.joystick = m.activity.joyReads;
    out.mouse = 0;
    out.tapeIn = m.activity.tapeEdges;
    out.tapeLoad = m.activity.tapeEdges;
    out.beeper = 0;
    out.psg = m.activity.soundWrites;
    out.videoFx = 0;
    const tape = m.tape;
    out.tapeTurbo = m.tapeTurboActive;
    out.tapeLoaded = tape.blocks.length > 0;
    out.tapePlaying = tape.playing && !tape.paused;
    out.tapePaused = tape.paused;
    out.tapeFinished = tape.finished;
    out.tapePosition = tape.position;
    out.casBlock = -1;
    out.fastRomLoading = false;
    out.tracingActive = m.traceActive;
    out.mdvCount = 0;
    out.mdvMotorMask = 0;
    sampleCbmDrives(out, m.drives);
  }
}
