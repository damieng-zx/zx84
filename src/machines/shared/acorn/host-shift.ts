/**
 * The host's own SHIFT key on the BBC Micro and the Electron.
 *
 * It is SHIFT on the machine too: programs read it as a key, and the OS waits
 * for it at the foot of a page. But a typed character brings the shift it needs
 * on the Acorn layout, and that can be none where the host needs one (`:` has a
 * key of its own), so such a character hides the host's SHIFT for as
 * long as its key is down.
 */

import type { HostKeyEvent } from '@/machines/machine.ts';

const LEFT = 1;
const RIGHT = 2;

export class HostShift {
  private keys = 0;
  /** The key of the character hiding SHIFT. */
  private hiddenBy: string | null = null;

  /** The host is holding SHIFT. */
  get held(): boolean { return this.keys !== 0; }

  /** The machine is to see it. */
  get showing(): boolean { return this.held && this.hiddenBy === null; }

  /** Takes a SHIFT key's event; false when it is some other key. */
  handle(event: HostKeyEvent, down: boolean): boolean {
    const key = event.code === 'ShiftLeft' ? LEFT : event.code === 'ShiftRight' ? RIGHT : 0;
    if (key === 0) return false;
    if (down) {
      this.keys |= key;
      // Pressed after the character, it is meant as a key of its own.
      this.hiddenBy = null;
    } else {
      // Windows can lose one key's release when both were down.
      this.keys = event.shift ? this.keys & ~key : 0;
    }
    return true;
  }

  /** The key `id` went down. `unshifted`: it types a character that must not
   *  have SHIFT with it. */
  pressed(id: string, unshifted: boolean): void { this.hiddenBy = unshifted ? id : null; }

  released(id: string): void { if (this.hiddenBy === id) this.hiddenBy = null; }

  reset(): void { this.keys = 0; this.hiddenBy = null; }
}
