/**
 * Starts a disk the user loaded to run. The console waits for a key at its title
 * screen and then for a choice from its menu, and the cartridge the disk is for
 * (`disk-cartridges.ts`) may want to know what to load.
 */

import type { Ti99Keyboard } from './ti99-keyboard.ts';

/** The program Extended BASIC runs from the disk in DSK1 as it starts. */
export const LOAD_PROGRAM = 'LOAD';

/** Frames running the console must read its keyboard before it is taken to be
 *  waiting for a key, and how long each key is held. */
const WAITING_FRAMES = 20;
/** The same after a key that may have changed the screen: Tunnels of Doom reads
 *  its keyboard while it still draws the menu, and takes nothing from it. */
const SETTLING_FRAMES = 60;
const HOLD_FRAMES = 6;
/** Frames before giving up on the console: some 20 seconds. */
const PATIENCE = 1200;
/** And on a program that is loading, for each key typed: the Editor/Assembler
 *  takes over a minute to load a long one. */
const LOADING_PATIENCE = 6000;
/** Frames it stays active after the last key at most, for a program that never
 *  shows anything: some 15 seconds. */
const OPENING = 900;

/**
 * Presses a key at the title screen, then the one for the cartridge, and then types
 * what the cartridge is to be told, each once the console waits for it. It stays
 * active, for the turbo, while Extended BASIC reads LOAD and checks it through on an
 * empty screen, which takes seconds, and until LOAD shows, plays or says something.
 */
export class DiskAutostart {
  private keys: string[] = [];
  private down = '';
  private last = '';
  private waited = 0;
  private held = 0;
  private left = 0;
  /** The console's menu has gone from the screen. */
  private cleared = false;
  /** There is something to type to the cartridge. */
  private typing = false;

  constructor(private readonly keyboard: Ti99Keyboard) {}

  get active(): boolean { return this.left > 0; }

  start(menuKey: string, typed = ''): void {
    this.cancel();
    this.keys = [' ', menuKey, ...typed];
    this.typing = typed !== '';
    this.left = PATIENCE;
  }

  cancel(): void {
    if (this.down) this.keyboard.charUp(this.down);
    this.down = this.last = '';
    this.waited = this.held = this.left = 0;
    this.cleared = false;
  }

  /** Once a frame, with whether the console read its keyboard in the last one, and
   *  whether there is anything to see or hear. */
  frame(keyboardRead: boolean, busy: boolean): void {
    if (!this.active) return;
    if (--this.left === 0) { this.cancel(); return; }
    if (this.down) {
      // Again each frame: the page releases every key when it loses the focus.
      if (++this.held < HOLD_FRAMES) { this.keyboard.charDown(this.down); return; }
      this.keyboard.charUp(this.down);
      this.last = this.down;
      this.down = '';
      this.waited = this.held = 0;
      if (this.keys.length === 0) this.left = OPENING;
      else if (this.typing) this.left = LOADING_PATIENCE;
      return;
    }
    if (this.keys.length === 0) {
      if (!busy) this.cleared = true;
      else if (this.cleared) this.cancel();
      return;
    }
    this.waited = keyboardRead ? this.waited + 1 : 0;
    if (this.waited < (this.typing && /[ \n\d]/.test(this.last) ? SETTLING_FRAMES : WAITING_FRAMES)) return;
    this.down = this.keys.shift()!;
    this.keyboard.charDown(this.down);
  }
}
