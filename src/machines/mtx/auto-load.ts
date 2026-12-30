/**
 * Start the mounted cassette, typing what a person would: `LOAD ""` at the
 * Ready prompt, then `RUN` for a program that comes back to Ready instead of
 * starting by itself. Ticked once a frame, so it runs headless too.
 *
 * Every wait has a limit. Reaching one ends the script quietly: a tape that
 * runs by itself never shows Ready again, which is the normal way out.
 */

/** Frames a key is held, and the gap after it. The ROM needs both. */
const KEY_DOWN_FRAMES = 4;
const KEY_UP_FRAMES = 4;
/** How long the ROM may take to reach its prompt after a reset. */
const PROMPT_LIMIT = 500;
/** How long LOAD may take to ask for the first block. */
const FIRST_READ_LIMIT = 200;
/** A tape is taken as loaded once nothing has been read for this long. */
const QUIET_FRAMES = 40;
/** How long after that a program may still come back to Ready. */
const RETURN_LIMIT = 100;
/** Reading the screen is not free, and the prompt is in no hurry. */
const LOOK_EVERY = 5;

/** What the script needs of the machine. */
export interface MtxAutoLoadHost {
  /** Press or release the key for a character (`\n` is RET). */
  key(char: string, down: boolean): void;
  /** The text on screen. */
  screen(): string;
  /** Blocks read from the cassette since it was mounted. */
  tapeReads(): number;
}

type Stage = 'idle' | 'prompt' | 'typing-load' | 'first-read' | 'loading' | 'returned' | 'typing-run';

export class MtxAutoLoad {
  private stage: Stage = 'idle';
  private frames = 0;
  private reads = 0;
  private text = '';
  private at = 0;

  constructor(private readonly host: MtxAutoLoadHost) {}

  get active(): boolean { return this.stage !== 'idle'; }

  /** Begin, from a machine that has just been reset. */
  start(): void {
    this.cancel();
    this.enter('prompt');
  }

  /** Stop, letting go of any key the script holds. */
  cancel(): void {
    if (this.text && this.at < this.text.length) this.host.key(this.text[this.at], false);
    this.text = '';
    this.at = 0;
    this.enter('idle');
  }

  /** One frame has run. */
  tick(): void {
    if (this.stage === 'idle') return;
    this.frames++;
    switch (this.stage) {
      case 'prompt':
        if (this.ready()) this.type('LOAD ""\n', 'typing-load');
        else if (this.frames > PROMPT_LIMIT) this.cancel();
        break;
      case 'typing-load':
        if (this.typed()) { this.reads = this.host.tapeReads(); this.enter('first-read'); }
        break;
      case 'first-read':
        if (this.host.tapeReads() !== this.reads) this.enter('loading');
        else if (this.frames > FIRST_READ_LIMIT) this.cancel();
        break;
      case 'loading': {
        const reads = this.host.tapeReads();
        if (reads !== this.reads) { this.reads = reads; this.frames = 0; }
        else if (this.frames > QUIET_FRAMES) this.enter('returned');
        break;
      }
      case 'returned':
        if (this.ready()) this.type('RUN\n', 'typing-run');
        else if (this.frames > RETURN_LIMIT) this.cancel();
        break;
      case 'typing-run':
        if (this.typed()) this.cancel();
        break;
    }
  }

  private enter(stage: Stage): void {
    this.stage = stage;
    this.frames = 0;
  }

  /** Whether the ROM's Ready is the last thing on screen. */
  private ready(): boolean {
    return this.frames % LOOK_EVERY === 0 && /(?:^|\n)\s*Ready\s*$/.test(this.host.screen());
  }

  private type(text: string, stage: Stage): void {
    this.text = text;
    this.at = 0;
    this.enter(stage);
    this.host.key(text[0], true);
  }

  /** Advance the typing by a frame; true once the last key is up. */
  private typed(): boolean {
    if (this.frames === KEY_DOWN_FRAMES) this.host.key(this.text[this.at], false);
    if (this.frames < KEY_DOWN_FRAMES + KEY_UP_FRAMES) return false;
    this.frames = 0;
    if (++this.at >= this.text.length) return true;
    this.host.key(this.text[this.at], true);
    return false;
  }
}
