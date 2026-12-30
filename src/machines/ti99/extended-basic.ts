/**
 * Extended BASIC, the cartridge nearly all disks and most listings are for. The
 * console has it in its port while the user has nothing in there, unless they
 * turn it off. It is Texas Instruments' own, so zx84 does not host it: it comes
 * from the set on archive.org the library uses, and the browser keeps it.
 *
 * It runs a program called LOAD from the disk in DSK1 as it starts, but the
 * console waits for a key at its title screen and then for a choice from its
 * menu. `DiskAutostart` presses both, for a disk the user loaded to run.
 */

import type { BootCartridgeRequest } from '@/machines/machine.ts';
import { parseTiDumps, tiMenu, tiOnlyCartridge } from '@/media/cartridge/ti-cartridge.ts';
import { unzip } from '@/media/zip.ts';
import { packTiCartridge } from './cartridge.ts';
import type { Ti99Keyboard } from './ti99-keyboard.ts';

export const EXTENDED_BASIC = 'Extended BASIC';
/** The program it looks for in DSK1. */
export const LOAD_PROGRAM = 'LOAD';

/** The console numbers its menu from 1, TI BASIC, and Libre99's keeps to that
 *  though it has none: a cartridge's own programs start at 2. */
const FIRST_CARTRIDGE_ENTRY = 2;

/** The key that picks Extended BASIC from the console's menu with this cartridge
 *  GROM in, or '' when it has none. Other makers' versions count too. */
export function extendedBasicKey(grom: Uint8Array): string {
  const entry = tiMenu(grom).findIndex((name) => /\b(?:EXTENDED |X-)BASIC\b/i.test(name));
  return entry < 0 ? '' : String(FIRST_CARTRIDGE_ENTRY + entry);
}

export const EXTENDED_BASIC_REQUEST: BootCartridgeRequest = {
  label: EXTENDED_BASIC,
  // One zip out of the set, which archive.org takes out of the large one.
  source: 'https://archive.org/download/Texas_Instruments_TI-99_4a_TOSEC_2012_04_23/Texas_Instruments_TI-99_4a_TOSEC_2012_04_23.zip/'
    + encodeURIComponent('Texas Instruments TI-99 4A [TOSEC]/Command Modules/Extended Basic v110 (1981)(Texas Instruments)[PHM 3026].zip'),
  async unpack(data) {
    const chips = tiOnlyCartridge(await unzip(data, ['']));
    const cartridge = chips && parseTiDumps(chips);
    if (!cartridge || cartridge.note !== '' || extendedBasicKey(cartridge.grom) === '') {
      throw new Error('That is not Extended BASIC');
    }
    return packTiCartridge(cartridge);
  },
};

/** Frames running the console must read its keyboard before it is taken to be
 *  waiting for a key, and how long each key is held. */
const WAITING_FRAMES = 20;
const HOLD_FRAMES = 6;
/** Frames before giving up: some 20 seconds. */
const PATIENCE = 1200;
/** Frames it stays active after the last key at most, for a program that never
 *  shows anything: some 15 seconds. */
const OPENING = 900;

/**
 * Presses a key at the title screen, and then the one for Extended BASIC. It stays
 * active, for the turbo, while Extended BASIC reads LOAD and checks it through on an
 * empty screen, which takes seconds, and until LOAD shows, plays or says something.
 */
export class DiskAutostart {
  private keys: string[] = [];
  private down = '';
  private waited = 0;
  private held = 0;
  private left = 0;
  /** The console's menu has gone from the screen. */
  private cleared = false;

  constructor(private readonly keyboard: Ti99Keyboard) {}

  get active(): boolean { return this.left > 0; }

  start(menuKey: string): void {
    this.cancel();
    this.keys = [' ', menuKey];
    this.left = PATIENCE;
  }

  cancel(): void {
    if (this.down) this.keyboard.charUp(this.down);
    this.down = '';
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
      this.down = '';
      this.waited = this.held = 0;
      if (this.keys.length === 0) this.left = OPENING;
      return;
    }
    if (this.keys.length === 0) {
      if (!busy) this.cleared = true;
      else if (this.cleared) this.cancel();
      return;
    }
    this.waited = keyboardRead ? this.waited + 1 : 0;
    if (this.waited < WAITING_FRAMES) return;
    this.down = this.keys.shift()!;
    this.keyboard.charDown(this.down);
  }
}
