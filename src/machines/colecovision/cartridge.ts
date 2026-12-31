/**
 * What the BIOS looks for in a cartridge: two bytes at 0x8000. AA 55 has it
 * show the title screen before starting the game, 55 AA start it at once, and
 * with anything else it asks for a cartridge.
 */

import type { ControllerKind } from '@/machines/colecovision/colecovision-input.ts';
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

/** Cartridges, by CRC-32, made for something other than the hand controllers.
 *  A game that also plays with those, and asks which is in, is not here. */
const AUTO_CONTROLLERS: ReadonlyMap<number, ControllerKind> = new Map([
  [0x6ca80b63, 'wheel'], // Turbo
  [0x56c358a6, 'wheel'], // Destructor
  [0x4025ac94, 'wheel'], // The Dukes of Hazzard
  [0x53d2651c, 'roller'], // Slither
  [0x5cdb00d3, 'roller'], // Slither (overdump)
  [0x5f20bf49, 'roller'], // Victory
  [0x8fd90a28, 'roller'], // Breakout Paddle (2001)
  [0xc52ffa82, 'roller'], // Double Breakout Beta 1 (2001-03-17)
  [0x1229e811, 'roller'], // Double Breakout Beta 2 (2001-03-23)
  [0x9c551386, 'super-action'], // Front Line
  [0xe16e0917, 'super-action'], // Front Line (alternate)
  [0x08990b8f, 'super-action'], // Front Line (overdump)
  [0x046f4b70, 'super-action'], // Rocky Super Action Boxing
  [0x43f03c6f, 'super-action'], // Super Action Baseball
  [0x97217677, 'super-action'], // Super Action Baseball (underdump)
  [0xe1b8eb25, 'super-action'], // Super Action Baseball (underdump)
  [0x62619dc0, 'super-action'], // Super Action Football
  [0xb00efd22, 'super-action'], // Super Action Football (alternate)
  [0xacac69dd, 'super-action'], // Super Action Soccer
]);

/** The controllers a cartridge is made for. */
export function autoControllers(crc: number): ControllerKind { return AUTO_CONTROLLERS.get(crc >>> 0) ?? 'hand'; }
