/**
 * Commodore 128 BASIC V7.0 listing and variable-table parser.
 *
 * BASIC 7.0 splits its memory over the 128's two 64K blocks: the program text
 * lives in block 0 (from $1C01, or $4001 while a graphics area is reserved)
 * and everything it builds — simple variables, arrays and the string text —
 * in block 1, where the variables start at $0400. So unlike the 64's V2 the
 * end of the program isn't a pointer into the same bank: the listing is found
 * by following the line links to the terminating zero link.
 *
 *   TXTTAB $2D  start of the program (block 0)
 *   VARTAB $2F  start of the simple variables (block 1)
 *   ARYTAB $31  end of the simple variables = start of the arrays
 *   STREND $33  end of the arrays = bottom of free memory
 *   $7D         BASIC's run-time stack pointer (block 0)
 *
 * A program line, a variable and an array are laid out as on the 64: a
 * 7-byte variable entry (name, then five value bytes — a real is the same
 * 5-byte float, a string is its length and a block-1 pointer), arrays with
 * their dimensions big-endian, last subscript first.
 *
 * The FOR, GOSUB and DO frames are not on the 6502 stack: BASIC 7.0 keeps its
 * own, growing down to $09FF. A FOR frame is the 64's 18 bytes (token $81,
 * variable address, STEP, its sign, TO limit, line, text pointer); a GOSUB
 * frame is 5 bytes led by $8D and a DO frame 5 bytes led by $EB (token, line,
 * text pointer).
 *
 * The keyword table is the one in the BASIC ROM: single-byte tokens from $80,
 * and two escape tokens, $CE and $FE, each followed by a second byte.
 *
 * Every pointer is checked before anything is decoded: when the tables do not
 * hold together the parsers return nothing rather than garbage.
 */

import type { BasicListingLine, BasicVariable } from './types.ts';
import { C64_CONTROL_NAMES } from './c64-basic-parser.ts';
import {
  FOR_FRAME, GOSUB_FRAME, listProgram, listVariables, readTables, TOK_FOR, TOK_GOSUB, V3_5_TOKENS, word,
  type CbmBasicDialect, type CbmBasicTables, type ControlNames,
} from './cbm-basic.ts';

const TXTTAB = 0x2D;
const STACK_PTR = 0x7D;

/** Block 1 starts here in the 128K image. */
const BLOCK1 = 0x10000;
/** Where BASIC's own FOR/GOSUB/DO stack ends (it grows down from here). */
const STACK_END = 0x09FF;
const STACK_FLOOR = 0x0900;
/** The top of what a program or a table can reach: the MMU's registers are above. */
const MEMORY_TOP = 0xFF00;

const TOK_DO = 0xEB;

/** The $CE escape: $CE02 upward. */
const TOKENS_CE = ['POT', 'BUMP', 'PEN', 'RSPPOS', 'RSPRITE', 'RSPCOLOR', 'XOR', 'RWINDOW', 'POINTER'];

/** The $FE escape: $FE02 upward. An empty name is an unused slot. */
const TOKENS_FE = [
  'BANK', 'FILTER', 'PLAY', 'TEMPO', 'MOVSPR', 'SPRITE', 'SPRCOLOR', 'RREG', 'ENVELOPE', 'SLEEP',
  'CATALOG', 'DOPEN', 'APPEND', 'DCLOSE', 'BSAVE', 'BLOAD', 'RECORD', 'CONCAT', 'DVERIFY',
  'DCLEAR', 'SPRSAV', 'COLLISION', 'BEGIN', 'BEND', 'WINDOW', 'BOOT', 'WIDTH', 'SPRDEF', 'QUIT',
  'STASH', '', 'FETCH', '', 'SWAP', 'OFF', 'FAST', 'SLOW',
];

/** The 64's names, but for the codes that the C128 System Guide, Appendix I,
 *  adds or gives another meaning. Colours are the 40-column screen's. */
const CONTROL_NAMES: ControlNames = {
  ...C64_CONTROL_NAMES,
  2: 'underline on', 7: 'bell', 8: undefined, 9: 'tab', 10: 'line feed', 11: 'dis shift+C=',
  12: 'ena shift+C=', 15: 'flash on', 24: 'tab set', 27: 'esc', 130: 'underline off', 143: 'flash off',
};

const BASIC_V7: CbmBasicDialect = {
  tokens: V3_5_TOKENS,
  escapes: { 0xCE: TOKENS_CE, 0xFE: TOKENS_FE },
  names: CONTROL_NAMES,
};

/** The pointers, if they describe a believable program and variable area; else null. */
function bounds(ram: Uint8Array): CbmBasicTables | null {
  if (ram.length < 0x20000) return null;
  const t = readTables(ram, TXTTAB);
  if (t.txt < 0x0400 || t.txt >= MEMORY_TOP) return null;
  if (t.vars < 0x0400 || t.vars > t.ary || t.ary > t.end || t.end > MEMORY_TOP) return null;
  return t;
}

/** Parse the BASIC program at TXTTAB from a 128K RAM image (block 0 first). */
export function parseC128Basic(ram: Uint8Array): BasicListingLine[] {
  const t = bounds(ram);
  return t ? listProgram(ram, t.txt, MEMORY_TOP, MEMORY_TOP, BASIC_V7) : [];
}

/** The FOR frames on BASIC's stack, newest first, if the stack chains from its pointer to its end; else none. */
function forFrames(ram: Uint8Array): number[] {
  const frames: number[] = [];
  let p = word(ram, STACK_PTR);
  if (p < STACK_FLOOR || p > STACK_END) return [];
  while (p < STACK_END) {
    const token = ram[p];
    if (token === TOK_FOR) { frames.push(p); p += FOR_FRAME; }
    else if (token === TOK_GOSUB || token === TOK_DO) p += GOSUB_FRAME;
    else return [];
  }
  return p === STACK_END ? frames : [];
}

/** The simple variables, the arrays, and the FOR loops in progress. The tables
 *  are in block 1 and the frames in block 0. */
export function parseC128BasicVariables(ram: Uint8Array): BasicVariable[] {
  const t = bounds(ram);
  return t ? listVariables(ram.subarray(BLOCK1, BLOCK1 + 0x10000), t, CONTROL_NAMES, ram, forFrames(ram)) : [];
}
