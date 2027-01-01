/**
 * Videopac cartridges: how each kind of board puts its ROM on the program bus.
 *
 * The slot has A0 to A9 and A11 but not A10, P10 and P11, P20 to P23, and the
 * data bus with its strobes. Images have no header, so size and checksum say
 * which board one came on.
 *
 *  - **plain**: one ROM and no logic. A 2K ROM sees $400-$7FF as its first 1K,
 *    and both $800-$BFF and $C00-$FFF as its second. On larger ones P10 and P11
 *    are the top address lines, which choose a 2K bank. Lines a smaller ROM does
 *    not have are not connected, so its banks repeat.
 *  - **data** (Videopacs 31 and 40): a 4K ROM that a program can also read as
 *    data. Program addresses reach the same place in the ROM, whatever the bank.
 *    While P11 is high, MOVX reads the ROM too, with P20 to P23 as the page.
 *  - **3k** (*Kill the Attacking Aliens*): P10 and P11 choose a 3K bank that
 *    fills $400 to $FFF. The file is the banks end to end.
 *
 *  - **latch** (four Videopac+ games of 12K or 16K): a write to $80-$FF of the
 *    external RAM sets a latch, whose low three bits choose a 2K bank while
 *    P10 is low. While it is high the last bank is there. A 12K one is a 4K ROM and
 *    an 8K one, and the 4K answers in the second 4K too.
 *
 * The slot also has a pin B, which only the G7400 listens to: see `keepsBorder`.
 *
 * (*data* and *3k* are as documented in MAME's `4in1.cpp` and `ktaa.cpp`,
 * read as a reference. *latch* was worked out from the four games' own code.)
 */

import { crc32 } from '@/utils/crc32.ts';
import { BIOS_SIZE } from './constants.ts';

export type CartridgeBoard = 'plain' | 'data' | '3k' | 'latch';

const BANK = 0x800;
/** The largest ROM P10 and P11 can reach. */
export const PLAIN_LIMIT = 4 * BANK;
const BANK_3K = 0xC00;
/** Banks behind the latch, and the one that is there without it. */
export const LATCH_BANKS = 8;

/** Images that came on a board of their own, by CRC-32. */
const BOARD_OF: ReadonlyMap<number, CartridgeBoard> = new Map([
  [0xAFB23F89, 'data'], // 31, Musician
  [0x3BFEF56B, 'data'], // 40, 4 in 1 Row
  [0x9B5E9356, 'data'], // 40, 4 en 1 Ligne
  [0x4E2CC6D3, '3k'], // Kill the Attacking Aliens
  [0xD94D4109, 'latch'], // Air Battle
  [0xBE11157C, 'latch'], // Neutron Star
  [0xC4134DF8, 'latch'], // Helicopter Rescue
  [0x0D2D721D, 'latch'], // Trans American Rally
]);

export function boardFor(image: Uint8Array): CartridgeBoard {
  return BOARD_OF.get(crc32(image)) ?? 'plain';
}

/** Images whose cartridges hold pin B high, by CRC-32 (from MAME's software list,
 *  which is in the public domain). The rest hold it low. */
const PIN_B_HIGH: ReadonlySet<number> = new Set([
  0x02743352, 0x06861A9C, 0x0D2D721D, 0x0E039F31, 0x105231F8, 0x1931F5C5,
  0x1C750349, 0x20E2F7BE, 0x2391C2FB, 0x26B0FF5B, 0x2FCE9245, 0x3026E732,
  0x3150A9BF, 0x38269D8B, 0x3C949A57, 0x4CEC1404, 0x4E2CC6D3, 0x50AF9D45,
  0x5987097E, 0x68560DC7, 0x6FABCB7E, 0x764894A1, 0x7C989567, 0x9585D511,
  0x9BC04EBB, 0x9D2C45DC, 0x9D72D4E9, 0x9E42E766, 0xA75C42F8, 0xA8DBED92,
  0xAC5C74E6, 0xB2F0F0B4, 0xB2FFB353, 0xB4735E6B, 0xB5FB1416, 0xB72B1494,
  0xB932D584, 0xBE11157C, 0xC4134DF8, 0xCFCA6F39, 0xD94D4109, 0xDEE70B33,
  0xE5D2CF23, 0xE5FB4260, 0xE8E985D4, 0xEE3EE642,
]);

/** Pin B high: the G7400 keeps the 8245's picture off the border. */
export function keepsBorder(image: Uint8Array): boolean {
  return PIN_B_HIGH.has(crc32(image));
}

/** Images whose player 1, or only player, has the left joystick, by CRC-32. On
 *  the rest it is the right one, or the game takes either. Measured in zx84. */
const LEFT_STICK_FIRST: ReadonlySet<number> = new Set([
  0xA7344D1F, // Atlantis
  0xFC5A7F08, 0x764894A1, // Attack of the Timelord, Terrahawks
  0xB07748E7, // Baseball
  0x6FABCB7E, 0x7C989567, 0xFD179F6D, // Clay Pigeon
  0x14B6CC76, 0x0F870806, // Computer Golf
  0x9BFC3E01, 0x50AF9D45, // Demon Attack
  0x4A3E2DC8, 0x7108E058, 0x4F73B44C, // K.C. Munchkin, the last a bad dump
  0xA6909A8B, // K.C.'s Krazy Chase
  0x68560DC7, // Moto-Crash
  0x26B0FF5B, 0x313547EB, // Nightmare
  0xD62814A3, 0xB2FFB353, // Pick Axe Pete
  0x5216771A, 0x1B188870, // Popeye
]);

export function leftStickFirst(image: Uint8Array): boolean {
  return LEFT_STICK_FIRST.has(crc32(image));
}

export type CartridgeProblem = 'empty' | 'needs a board';

/** The image as the latch board's address lines see it. */
export function latchImage(image: Uint8Array): Uint8Array {
  if (image.length !== 0x3000) return image;
  const out = new Uint8Array(LATCH_BANKS * BANK);
  out.set(image.subarray(0, 0x1000));
  out.set(image, 0x1000);
  return out;
}

export function cartridgeProblem(data: Uint8Array): CartridgeProblem | null {
  if (data.length === 0) return 'empty';
  return data.length > PLAIN_LIMIT && boardFor(data) === 'plain' ? 'needs a board' : null;
}

/** Where a program address is in the ROM, for one setting of P10 and P11. */
function romOffset(addr: number, bank: number, board: CartridgeBoard): number {
  switch (board) {
    case 'plain': case 'latch': return bank * BANK + ((addr & 0x800) >> 1) + (addr & 0x3FF);
    case 'data': return addr;
    case '3k': return bank * BANK_3K + addr - BIOS_SIZE;
  }
}

/** Lay `image` out as the CPU sees it from $400, for one setting of P10 and P11. */
export function mapBank(program: Uint8Array, image: Uint8Array, bank: number, board: CartridgeBoard = 'plain'): void {
  let size = BANK;
  while (size < image.length) size *= 2;
  for (let addr = BIOS_SIZE; addr < program.length; addr++) {
    const offset = romOffset(addr, bank, board) & (size - 1);
    program[addr] = offset < image.length ? image[offset] : 0xFF;
  }
}
