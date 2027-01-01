/**
 * Types the commands that start a program, for a disk that only boots to the DOS
 * prompt or a tape that wants a LOAD and a RUN. Ticked once a frame, so it runs
 * headless too.
 */

/** Frames a key is held, and the gap after it: the Einstein's MOS needs both. */
const KEY_DOWN_FRAMES = 5;
const KEY_UP_FRAMES = 5;
/** Frames before giving up on the prompt: 30 seconds, more than any DOS takes. */
const PROMPT_LIMIT = 1500;
/** Reading the screen is not free, and the prompt is in no hurry. */
const LOOK_EVERY = 5;

/** One thing to type, and what the screen matches when it is time. */
export interface StartStep { readonly prompt: RegExp; readonly text: string }

/** What the typing needs of the machine. */
export interface StartTypingHost {
  /** Press or release the key for a character (`\n` is ENTER). */
  key(char: string, down: boolean): void;
  /** The text on screen. */
  screen(): string;
  /** What the screen matches once the system is waiting for a command. */
  readonly prompt: RegExp;
  /** A tape is being read: the prompt may take as long as it needs. */
  loading?(): boolean;
  /** The prompt is up: called before the first key of each step. */
  ready?(): void;
}

/** The lines of `text`, each to be typed and entered at the same prompt. */
export const linesAt = (prompt: RegExp, text: string): StartStep[] =>
  text.split('\n').filter(line => line !== '').map(line => ({ prompt, text: `${line}\n` }));

export class StartTyping {
  private steps: StartStep[] = [];
  private at = 0;
  private frames = 0;
  private typing = false;

  constructor(private readonly host: StartTypingHost) {}

  get active(): boolean { return this.steps.length > 0; }

  /** Begin, from a machine that has just been reset. Text on its own waits for
   *  the host's prompt; steps are typed in turn, each at its own. */
  start(what: string | readonly StartStep[]): void {
    this.cancel();
    const steps = typeof what === 'string' ? [{ prompt: this.host.prompt, text: what }] : what;
    this.steps = steps.filter(step => step.text !== '');
  }

  /** Stop, letting go of any key held. */
  cancel(): void {
    if (this.typing && this.frames < KEY_DOWN_FRAMES) this.host.key(this.steps[0].text[this.at], false);
    this.steps = [];
    this.at = this.frames = 0;
    this.typing = false;
  }

  /** One frame has run. */
  tick(): void {
    if (!this.active) return;
    this.frames++;
    const { prompt, text } = this.steps[0];
    if (!this.typing) {
      if (this.host.loading?.()) { this.frames = 0; return; }
      if (this.frames % LOOK_EVERY === 0 && prompt.test(this.host.screen())) {
        this.typing = true;
        this.frames = 0;
        this.host.ready?.();
        this.host.key(text[0], true);
      } else if (this.frames > PROMPT_LIMIT) this.cancel();
      return;
    }
    // Again each frame: the page releases every key when it loses the focus.
    if (this.frames < KEY_DOWN_FRAMES) { this.host.key(text[this.at], true); return; }
    if (this.frames === KEY_DOWN_FRAMES) this.host.key(text[this.at], false);
    if (this.frames < KEY_DOWN_FRAMES + KEY_UP_FRAMES) return;
    this.frames = 0;
    if (this.at + 1 === text.length) {
      this.steps.shift();
      this.at = 0;
      this.typing = false;
      return;
    }
    this.host.key(text[++this.at], true);
  }
}
