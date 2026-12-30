/**
 * SG-1000 / SC-3000 cartridge boards.
 *
 * A cartridge owns 0x0000-0xBFFF and holds up to 48K of ROM with no bank
 * switching. What varies is the RAM some boards add, for the console's 1K or the
 * computer's 2K is very little:
 *
 *   othello    2K at 8000-9FFF, repeated (Othello, BASIC Level II)
 *   castle     8K at 8000-9FFF (The Castle)
 *   music      16K at 8000-BFFF (Music Editor)
 *   basic3     32K at 8000-FFFF, in place of the machine's own RAM (BASIC Level III)
 *   taiwan-a   8K at 2000-3FFF, over the ROM (RAM adapters sold in Taiwan)
 *   taiwan-b   8K at C000-FFFF, repeated, in place of the machine's own RAM: the
 *              memory of a Mark III, which some Korean and home-made programs expect
 *
 * A ROM image does not say which board it came on. The known ones are named by
 * checksum (from MAME's software lists); a Level III BASIC and The Castle also by
 * a text they contain, a Taiwanese conversion by its shape, and a program for 8K
 * by where it puts its stack. A board that is
 * not recognised can be chosen in the Hardware pane.
 */

import { crc32 } from '@/utils/crc32.ts';

export type SgBoard = 'plain' | 'othello' | 'castle' | 'music' | 'basic3' | 'taiwan-a' | 'taiwan-b';

export interface SgBoardInfo {
  readonly id: SgBoard;
  readonly label: string;
  /** Where the board's own RAM starts, how much there is, and where it stops
   *  answering (it repeats through the range). Zero bytes on a plain ROM. */
  readonly ramBase: number;
  readonly ramSize: number;
  readonly ramEnd: number;
}

export const SG_BOARDS: readonly SgBoardInfo[] = [
  { id: 'plain', label: 'ROM only', ramBase: 0, ramSize: 0, ramEnd: 0 },
  { id: 'othello', label: '2K RAM at 8000 (Othello, BASIC II)', ramBase: 0x8000, ramSize: 0x0800, ramEnd: 0xA000 },
  { id: 'castle', label: '8K RAM at 8000 (The Castle)', ramBase: 0x8000, ramSize: 0x2000, ramEnd: 0xA000 },
  { id: 'music', label: '16K RAM at 8000 (Music Editor)', ramBase: 0x8000, ramSize: 0x4000, ramEnd: 0xC000 },
  { id: 'basic3', label: '32K RAM at 8000 (BASIC III)', ramBase: 0x8000, ramSize: 0x8000, ramEnd: 0x10000 },
  { id: 'taiwan-a', label: '8K RAM at 2000 (Taiwan, type A)', ramBase: 0x2000, ramSize: 0x2000, ramEnd: 0x4000 },
  { id: 'taiwan-b', label: '8K RAM at C000 (Taiwan type B, Mark III)', ramBase: 0xC000, ramSize: 0x2000, ramEnd: 0x10000 },
];

export function sgBoard(id: SgBoard): SgBoardInfo {
  return SG_BOARDS.find(b => b.id === id)!;
}

export function isSgBoard(value: string): value is SgBoard {
  return SG_BOARDS.some(b => b.id === value);
}

/** The most a cartridge can hold without switching banks. */
export const SG_CART_MAX = 0xC000;

/** Boards by the CRC-32 of the whole image. */
const KNOWN: Readonly<Record<number, SgBoard>> = {
  0xAF4F14BC: 'othello',   // Othello
  0x1D1A0CA3: 'othello',   // Hei Bai Qi
  0xF691F9C7: 'othello',   // BASIC Level II, Japan
  0xCDF7BDF3: 'othello',   // BASIC Level II 1.0b, Japan
  0xB7EC1307: 'othello',   // BASIC Level II, export
  0x092F29D6: 'castle',
  0x622010E1: 'music',
  0x2EC28526: 'music',     // Music, Japan
  0x55F47493: 'basic3',    // BASIC Level III 1.1, Japan
  0xA46E3C73: 'basic3',    // BASIC Level III 1.0, Japan
  0x5D9F11CA: 'basic3',    // BASIC Level III, export
  0x78A37CBC: 'basic3',    // Home BASIC
  0xD5E919C1: 'basic3',    // Link World
  0xCE5648C3: 'taiwan-a',
  0xFC87463C: 'taiwan-a',
  0x223397A1: 'taiwan-a',
  0x281D2888: 'taiwan-a',
  0xDF7CBFA5: 'taiwan-a',
  0x306D5F78: 'taiwan-a',
  0x29E047CC: 'taiwan-a',
  0xC550B4F0: 'taiwan-a',
  0x5CBD1163: 'taiwan-a',
  0x2E7166D5: 'taiwan-a',
  0xE0816BB7: 'taiwan-a',
  0x69FC1494: 'taiwan-b',
  0x2E366CCF: 'taiwan-b',
  0xFFC4EE3F: 'taiwan-b',
  0xAAAC12CF: 'taiwan-b',
  0xD2EDD329: 'taiwan-b',
  0x7F7F009D: 'taiwan-b',  // Circus Charlie, Korea
};

function hasText(rom: Uint8Array, at: number, text: string): boolean {
  if (at + text.length > rom.length) return false;
  for (let i = 0; i < text.length; i++) if (rom[at + i] !== text.charCodeAt(i)) return false;
  return true;
}

/** Stores to absolute addresses that make a Taiwanese board out of an empty 2000-3FFF. */
const TAIWAN_STORES = 10;

/**
 * A Taiwanese conversion of an MSX or ColecoVision game leaves 2000-3FFF empty
 * for the adapter's RAM. Which of the two adapters it wants shows in where its
 * code stores: the opcode 32 is LD (nn),A.
 */
function taiwanBoard(rom: Uint8Array): SgBoard | null {
  if (rom.length < 0x8000) return null;
  for (let a = 0x2000; a < 0x4000; a++) if (rom[a] !== 0xFF) return null;
  // The 32K Lode Runner also leaves that range empty, and is a plain ROM.
  if (hasText(rom, 0x226C, 'LICENSEDFROMBRODERBUND@SOFTWARE@INC')) return null;
  let low = 0, high = 0;
  for (let a = 0; a + 2 < rom.length; a++) {
    if (rom[a] !== 0x32) continue;
    const page = rom[a + 2] >> 4;
    if (page === 0x2 || page === 0x3) low++;
    else if (page >= 0xD) high++;
  }
  if (Math.max(low, high) <= TAIWAN_STORES) return null;
  return low > high ? 'taiwan-a' : 'taiwan-b';
}

/** The program opens with DI : IM 1 : LD SP,DFnn, so it counts on RAM up to DFFF. */
function wantsMarkIIIRam(rom: Uint8Array): boolean {
  return rom.length > 6 && rom[0] === 0xF3 && rom[1] === 0xED && rom[2] === 0x56 && rom[3] === 0x31 && rom[5] === 0xDF;
}

/** The board an image most likely came on. */
export function detectSgBoard(rom: Uint8Array): SgBoard {
  const known = KNOWN[crc32(rom) >>> 0];
  if (known) return known;
  if (hasText(rom, 0x1CC3, 'ASCII 1986')) return 'castle';
  if (hasText(rom, 0x6A20, 'SC-3000 BASIC Level 3')) return 'basic3';
  if (wantsMarkIIIRam(rom)) return 'taiwan-b';
  return taiwanBoard(rom) ?? 'plain';
}

/** Terebi Oekaki, which draws with a tablet built into its cartridge. */
export function hasTablet(rom: Uint8Array): boolean {
  return hasText(rom, 0x13B3, 'annakmn');
}

/** The ROM in a dump: without the 512-byte header some copiers put in front, or
 *  null when it is empty or needs bank switching. */
export function sgCartridgeImage(data: Uint8Array): Uint8Array | null {
  const image = data.length > 0x200 && (data.length & 0x3FF) === 0x200 ? data.subarray(0x200) : data;
  return image.length === 0 || image.length > SG_CART_MAX ? null : image.slice();
}
