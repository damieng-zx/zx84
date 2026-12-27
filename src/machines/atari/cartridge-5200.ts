/**
 * Atari 5200 cartridge images: which board a dump belongs to.
 *
 * The 5200 gives its cartridge the whole of $4000-$BFFF, with no control area
 * and no RAM underneath. The boards, by their `.car` type:
 *
 *   20  4K     repeated through $8000-$BFFF
 *   19  8K     at $8000 and again at $A000
 *   16  16K    one chip, at $8000
 *    6  16K    two chips: the first 8K at $4000 and $6000, the second at
 *              $8000 and $A000
 *    4  32K    fills the window
 *    7  40K    Bounty Bob Strikes Back: two 4K windows at $4000 and $5000,
 *              each switched by an access to its own $xFF6-$xFF9, and a fixed
 *              8K at $8000 and $A000
 *   71-74      Super Cart, 64K to 512K: 32K banks chosen by reads of
 *              $BFC0-$BFFF
 *
 * (Source: the `.car` format's cart.txt.) A headerless dump only shows its
 * size, which settles every board but the 16K ones. Those are told apart by
 * what the program expects: see `detect16k`.
 */

import {
  CAR_5200_TYPES, CAR_TYPES, CART_SIZE, type Atari5200CartType,
} from './cartridge.ts';

export type Cart5200Parse =
  | { readonly type: Atari5200CartType; readonly image: Uint8Array }
  | { readonly error: string };

const BY_SIZE: Readonly<Record<number, Atari5200CartType>> = {
  0x1000: 'a52-4', 0x2000: 'a52-8', 0x8000: 'a52-32', 0xA000: 'a52-bb40',
  0x10000: 'a52-sc64', 0x20000: 'a52-sc128', 0x40000: 'a52-sc256', 0x80000: 'a52-sc512',
};

/** JMP, JSR and LDA absolute: the operands that show where code thinks it is. */
const ABSOLUTE = new Set([0x4C, 0x20, 0xAD]);

/**
 * A headerless 16K dump's board. The two put different halves of the window to
 * use: on the one-chip board everything is at $8000-$BFFF, while the two-chip
 * board has its first 8K below $8000. So a start address below $8000, or code
 * that refers mostly to $4000-$7FFF rather than to $8000-$9FFF (which on a
 * two-chip board only repeats the top 8K), means two chips.
 */
function detect16k(d: Uint8Array): Atari5200CartType {
  const start = d[0x3FFE] | (d[0x3FFF] << 8);
  if (start >= 0x4000 && start < 0x8000) return 'a52-16x2';
  let low = 0;
  let mid = 0;
  for (let i = 0; i + 2 < d.length; i++) {
    if (!ABSOLUTE.has(d[i])) continue;
    const page = d[i + 2] >> 5;
    if (page === 2 || page === 3) low++;
    else if (page === 4) mid++;
  }
  return low > mid ? 'a52-16x2' : 'a52-16';
}

/** Identify a 5200 cartridge image (raw or `.car`). */
export function parse5200Cartridge(data: Uint8Array): Cart5200Parse {
  let image = data;
  let type: Atari5200CartType | undefined;
  if (data.length >= 16 && String.fromCharCode(data[0], data[1], data[2], data[3]) === 'CART') {
    const n = (data[4] << 24) | (data[5] << 16) | (data[6] << 8) | data[7];
    type = CAR_5200_TYPES[n];
    if (!type) {
      return { error: CAR_TYPES[n] ? 'That cartridge is for the Atari computers' : `Cartridge type ${n} is not supported` };
    }
    image = data.subarray(16);
  }
  type ??= image.length === 0x4000 ? detect16k(image) : BY_SIZE[image.length];
  if (!type) {
    return { error: `A 5200 cartridge must be 4K, 8K, 16K, 32K, 40K, 64K, 128K, 256K or 512K (got ${image.length} bytes)` };
  }
  const want = CART_SIZE[type];
  if (image.length !== want) return { error: `That cartridge type is ${want / 1024}K (got ${image.length} bytes)` };
  return { type, image: image.slice() };
}
