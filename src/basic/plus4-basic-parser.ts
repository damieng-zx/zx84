/**
 * Commodore Plus/4 BASIC 3.5 listing parser.
 *
 * BASIC 3.5 is BASIC V2 with a longer keyword table: it keeps the same zero-page
 * pointers ($2B-$37), the same line layout and the same variable and array
 * tables, so the 64's reader serves and only the names differ. The keywords are
 * the ones in the BASIC 3.5 ROM (`basic-318006-01.rom`, $818E upward): from $80,
 * ending at WHILE ($FD), then a zero terminator. There are no $CE/$FE escape
 * tokens — those are BASIC 7.0 on the 128; in 3.5, $CC is RGR, $CD RCLR and
 * $CE RLUM.
 */

import type { BasicListingLine, BasicVariable } from './types.ts';
import { C64_CONTROL_NAMES, parseC64Basic, parseC64BasicVariables } from './c64-basic-parser.ts';
import { V3_5_TOKENS, type CbmBasicDialect } from './cbm-basic.ts';

const BASIC_V3_5: CbmBasicDialect = {
  tokens: V3_5_TOKENS,
  /** The 64's names, but for the second eight colours, FLASH, HELP and ESC. The
   *  codes are in the KERNAL's colour table ($E133) and its key tables ($E026 on),
   *  and the names are on the front of the keys. */
  names: {
    ...C64_CONTROL_NAMES,
    27: 'esc', 130: 'flash on', 132: 'flash off', 140: 'help',
    150: 'yellow-green', 151: 'pink', 152: 'blue-green', 153: 'lt. blue', 154: 'dk. blue', 155: 'lt. green',
  },
};

/** Parse the BASIC 3.5 program at TXTTAB from a 64K RAM image. */
export function parsePlus4Basic(ram: Uint8Array): BasicListingLine[] {
  return parseC64Basic(ram, BASIC_V3_5);
}

export function parsePlus4BasicVariables(ram: Uint8Array): BasicVariable[] {
  return parseC64BasicVariables(ram, BASIC_V3_5.names);
}
