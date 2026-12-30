/**
 * What the BIOS looks for in a cartridge: two bytes at 0x8000. AA 55 has it
 * show the title screen before starting the game, 55 AA start it at once, and
 * with anything else it asks for a cartridge.
 */

import { CART_WINDOW } from './colecovision-memory.ts';

export type CartridgeHeader = 'title' | 'direct';

export function cartridgeHeader(data: Uint8Array): CartridgeHeader | null {
  if (data[0] === 0xAA && data[1] === 0x55) return 'title';
  if (data[0] === 0x55 && data[1] === 0xAA) return 'direct';
  return null;
}

/** The bank a MegaCart switches. */
const MEGACART_BANK = 0x4000;

/**
 * The part of an image that fits the cartridge window, or null for one that
 * needs its banks switched. A dump can carry a few stray bytes past the end of
 * a 32K cartridge: with less than a whole bank over, and the header at the
 * start where the BIOS wants it, it is a 32K cartridge and they are dropped.
 */
export function cartridgeImage(data: Uint8Array): Uint8Array | null {
  if (data.length <= CART_WINDOW) return data;
  const stray = data.length - CART_WINDOW < MEGACART_BANK && cartridgeHeader(data) !== null;
  return stray ? data.subarray(0, CART_WINDOW) : null;
}
