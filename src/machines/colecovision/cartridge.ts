/**
 * What the BIOS looks for in a cartridge: two bytes at 0x8000. AA 55 has it
 * show the title screen before starting the game, 55 AA start it at once, and
 * with anything else it asks for a cartridge.
 */

import type { Expansion } from '@/machines/colecovision/colecovision-memory.ts';

export type CartridgeHeader = 'title' | 'direct';

/** The most a cartridge without banks can hold. */
const PLAIN_CARTRIDGE = 0x8000;
/** The bank a MegaCart switches. */
export const MEGACART_BANK = 0x4000;
/** The largest MegaCart: 64 banks, one for each select address. */
export const MAX_CARTRIDGE = 0x100000;

function headerAt(data: Uint8Array, at: number): CartridgeHeader | null {
  if (data[at] === 0xAA && data[at + 1] === 0x55) return 'title';
  if (data[at] === 0x55 && data[at + 1] === 0xAA) return 'direct';
  return null;
}

/** The header of a cartridge image, from the bank that is at 0x8000: the last
 *  one of a MegaCart. */
export function cartridgeHeader(data: Uint8Array): CartridgeHeader | null {
  return headerAt(data, data.length > PLAIN_CARTRIDGE ? data.length - MEGACART_BANK : 0);
}

/** Whether an image is a MegaCart: 64K to 1M, a power of two, with the header
 *  in its last bank. */
function isMegaCart(data: Uint8Array): boolean {
  const { length } = data;
  return length > PLAIN_CARTRIDGE && length <= MAX_CARTRIDGE && (length & (length - 1)) === 0
    && cartridgeHeader(data) !== null;
}

/**
 * The image to put in the slot, or null for one on a board zx84 does not know.
 * A dump can carry a few stray bytes past the end of a 32K cartridge: with less
 * than a whole bank over, and the header at the start where the BIOS wants it,
 * it is a 32K cartridge and they are dropped.
 */
export function cartridgeImage(data: Uint8Array): Uint8Array | null {
  if (data.length <= PLAIN_CARTRIDGE || isMegaCart(data)) return data;
  const stray = data.length - PLAIN_CARTRIDGE < MEGACART_BANK && headerAt(data, 0) !== null;
  return stray ? data.subarray(0, PLAIN_CARTRIDGE) : null;
}

/**
 * Programs, by CRC-32, that do not get on with the Super Game Module.
 *
 * Most expect RAM at 0x2000 without switching it in, as a cartridge finds it on
 * an Adam, and crash or stay blank without it. Super DK! writes the Adam's
 * memory map port, 0x7F, which the module takes as an order to put its RAM in
 * place of the BIOS.
 */
const AUTO_EXPANSION: ReadonlyMap<number, Expansion> = new Map([
  [0xda521d6d, 'ram24k'], // Dragon's Lair (prototype, 1984-04-16)
  [0xb42f4e5b, 'ram24k'], // Donkey Kong Arcade (2005-10-17)
  [0x4280e9f1, 'ram24k'], // Donkey Kong Arcade (2005-10-20)
  [0x54f7f145, 'ram24k'], // Donkey Kong Arcade (2005-10-21)
  [0xd849705b, 'ram24k'], // Donkey Kong Arcade (2005-10-22)
  [0x529fbbaf, 'ram24k'], // Donkey Kong Arcade (2005-10-25)
  [0xb1215c7a, 'ram24k'], // Game Pack Demo 2 (2002-05-20)
  [0xef25af90, 'none'], // Super DK! (prototype, 1982)
]);

/** The expansion that suits a cartridge. The Super Game Module does nothing
 *  until a program switches it on, so it is the answer for all but a few. */
export function autoExpansion(crc: number): Expansion { return AUTO_EXPANSION.get(crc >>> 0) ?? 'sgm'; }
