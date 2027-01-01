/**
 * Types the command that starts a disk, for one that only boots to the DOS
 * prompt. Ticked once a frame, so it runs headless too.
 */

/** Frames a key is held, and the gap after it: the Einstein's MOS needs both. */
const KEY_DOWN_FRAMES = 5;
const KEY_UP_FRAMES = 5;
/** Frames before giving up on the prompt: 30 seconds, more than any DOS takes. */
const PROMPT_LIMIT = 1500;
/** Reading the screen is not free, and the prompt is in no hurry. */
const LOOK_EVERY = 5;

/** What the typing needs of the machine. */
export interface StartTypingHost {
  /** Press or release the key for a character (`\n` is ENTER). */
  key(char: string, down: boolean): void;
  /** The text on screen. */
  screen(): string;
  /** What the screen matches once the system is waiting for a command. */
  readonly prompt: RegExp;
  /** The prompt is up: called once, before the first key. */
  ready?(): void;
}

export class StartTyping {
  private text = '';
  private at = 0;
  private frames = 0;
  private typing = false;

  constructor(private readonly host: StartTypingHost) {}

  get active(): boolean { return this.text !== ''; }

  /** Begin, from a machine that has just been reset. */
  start(text: string): void {
    this.cancel();
    this.text = text;
  }

  /** Stop, letting go of any key held. */
  cancel(): void {
    if (this.typing && this.frames < KEY_DOWN_FRAMES) this.host.key(this.text[this.at], false);
    this.text = '';
    this.at = this.frames = 0;
    this.typing = false;
  }

  /** One frame has run. */
  tick(): void {
    if (!this.active) return;
    this.frames++;
    if (!this.typing) {
      if (this.frames % LOOK_EVERY === 0 && this.host.prompt.test(this.host.screen())) {
        this.typing = true;
        this.frames = 0;
        this.host.ready?.();
        this.host.key(this.text[0], true);
      } else if (this.frames > PROMPT_LIMIT) this.cancel();
      return;
    }
    // Again each frame: the page releases every key when it loses the focus.
    if (this.frames < KEY_DOWN_FRAMES) { this.host.key(this.text[this.at], true); return; }
    if (this.frames === KEY_DOWN_FRAMES) this.host.key(this.text[this.at], false);
    if (this.frames < KEY_DOWN_FRAMES + KEY_UP_FRAMES) return;
    if (this.at + 1 === this.text.length) { this.cancel(); return; }
    this.frames = 0;
    this.host.key(this.text[++this.at], true);
  }
}
