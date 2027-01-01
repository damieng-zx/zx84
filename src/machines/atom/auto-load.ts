/**
 * Start the mounted cassette, typing what a person would: a command at the `>`
 * prompt, a key when the OS asks for the tape with PLAY TAPE, and the next
 * command when the prompt comes back. `*RUN "NAME"` is enough for a program that
 * starts itself; the others take `LOAD "NAME"` and `RUN`. Ticked once a frame, so
 * it runs headless too.
 *
 * A program in several parts asks again as each one is loaded, and gets its key
 * as long as it asks soon after the last. One that asks later, from a menu, is
 * left to the person at the keyboard.
 *
 * Every wait has a limit. Reaching one ends the script quietly, which is the
 * normal way out: the program is running and never asks again.
 */

/** How long the OS may take to reach its prompt after a reset. */
const PROMPT_LIMIT = 300;
/** How long a command may take to ask for the tape. */
const ASK_LIMIT = 120;
/** How long the OS may take to start reading once it has its key. */
const READ_LIMIT = 60;
/** How long after a part has loaded the program may still ask for another. */
const NEXT_PART_LIMIT = 120;
/** Reading the screen is not free, and the prompt is in no hurry. */
const LOOK_EVERY = 5;

/** What the script needs of the machine. */
export interface AtomAutoLoadHost {
  /** Queue text at the keyboard (`\n` is RETURN). */
  type(text: string): void;
  /** Keys still to be typed. */
  typing(): boolean;
  /** The text on screen. */
  screen(): string;
  /** The OS is reading the cassette. */
  reading(): boolean;
}

type Stage = 'idle' | 'prompt' | 'typing' | 'ask' | 'key' | 'loading' | 'next-part';

export class AtomAutoLoad {
  private stage: Stage = 'idle';
  private frames = 0;
  private commands: string[] = [];

  constructor(private readonly host: AtomAutoLoadHost) {}

  get active(): boolean { return this.stage !== 'idle'; }

  /** Begin, from a machine that has just been reset. `text` holds one command
   *  to a line. */
  start(text: string): void {
    this.commands = text.split('\n').filter(line => line !== '');
    this.enter('prompt');
  }

  cancel(): void { this.enter('idle'); }

  /** One frame has run. */
  tick(): void {
    if (this.stage === 'idle') return;
    this.frames++;
    switch (this.stage) {
      case 'prompt':
        if (!this.nextCommand()) this.limit(PROMPT_LIMIT);
        break;
      case 'typing':
        if (!this.host.typing()) this.enter('ask');
        break;
      case 'ask':
        if (!this.askedForTape() && !this.nextCommand()) this.limit(ASK_LIMIT);
        break;
      case 'key':
        if (this.host.reading()) this.enter('loading');
        else this.limit(READ_LIMIT);
        break;
      case 'loading':
        if (!this.host.reading()) this.enter('next-part');
        break;
      case 'next-part':
        // A program can also load its next part without asking.
        if (this.host.reading()) this.enter('loading');
        else if (!this.askedForTape() && !this.nextCommand()) this.limit(NEXT_PART_LIMIT);
        break;
    }
  }

  /** Give PLAY TAPE its key, if it is the last thing on screen. */
  private askedForTape(): boolean {
    if (!this.shows(/PLAY TAPE\s*$/)) return false;
    this.host.type(' ');
    this.enter('key');
    return true;
  }

  /** Type the next command, if the prompt is waiting for it. */
  private nextCommand(): boolean {
    if (this.commands.length === 0 || !this.shows(/(?:^|\n)>\s*$/)) return false;
    this.host.type(`${this.commands.shift()}\n`);
    this.enter('typing');
    return true;
  }

  private shows(pattern: RegExp): boolean {
    return this.frames % LOOK_EVERY === 0 && pattern.test(this.host.screen());
  }

  private limit(frames: number): void {
    if (this.frames > frames) this.cancel();
  }

  private enter(stage: Stage): void {
    this.stage = stage;
    this.frames = 0;
  }
}
