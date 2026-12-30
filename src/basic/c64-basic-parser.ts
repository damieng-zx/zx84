/**
 * Commodore 64 BASIC V2 listing and variable-table parser.
 *
 * BASIC V2 keeps its state in RAM, bounded by zero-page pointers (Mapping the
 * Commodore 64, $2B-$37):
 *
 *   TXTTAB $2B  start of the program (normally $0801)
 *   VARTAB $2D  end of the program = start of the simple variables
 *   ARYTAB $2F  end of the simple variables = start of the arrays
 *   STREND $31  end of the arrays = bottom of free memory
 *
 * The lines and tables themselves are every Commodore BASIC's (`cbm-basic.ts`).
 * The VIC-20's BASIC is the same V2, and the Plus/4's 3.5 keeps its tables the
 * same way.
 *
 * FOR loops live on the 6502 stack, in 18-byte frames led by $81; a GOSUB is a
 * 5-byte frame led by $8D.
 *
 * Every pointer is checked before anything is decoded: when the tables do not
 * hold together (BASIC not started, a game owning zero page) the parsers
 * return nothing rather than garbage.
 */

import type { BasicListingLine, BasicVariable } from './types.ts';
import {
  FOR_FRAME, formatCbmFloat, GOSUB_FRAME, listProgram, listVariables, readTables, TOK_FOR, TOK_GOSUB,
  V2_TOKENS, type CbmBasicDialect, type CbmBasicTables, type ControlNames,
} from './cbm-basic.ts';

export { formatCbmFloat as formatC64Float };

const TXTTAB = 0x2B;

/** Where BASIC's frames end: just under its two return addresses. */
const STACK_TOP = 0x01F9;

/** The names in the Commodore 64 Programmer's Reference Guide, Appendix C
 *  ("ASCII and CHR$ codes"). */
export const C64_CONTROL_NAMES: ControlNames = {
  5: 'white', 8: 'dis shift+C=', 9: 'ena shift+C=', 13: 'return', 14: 'lower case',
  17: 'down', 18: 'rvs on', 19: 'home', 20: 'del', 28: 'red', 29: 'right', 30: 'green', 31: 'blue',
  129: 'orange', 133: 'f1', 134: 'f3', 135: 'f5', 136: 'f7', 137: 'f2', 138: 'f4', 139: 'f6', 140: 'f8',
  141: 'shift return', 142: 'upper case', 144: 'black', 145: 'up', 146: 'rvs off', 147: 'clear',
  148: 'inst', 149: 'brown', 150: 'lt. red', 151: 'grey 1', 152: 'grey 2', 153: 'lt. green',
  154: 'lt. blue', 155: 'grey 3', 156: 'purple', 157: 'left', 158: 'yellow', 159: 'cyan',
  160: 'shift space',
};

const BASIC_V2: CbmBasicDialect = { tokens: V2_TOKENS, names: C64_CONTROL_NAMES };

/** The pointers, if they describe a believable program image; else null. */
function bounds(ram: Uint8Array): CbmBasicTables | null {
  if (ram.length < 0x10000) return null;
  const t = readTables(ram, TXTTAB);
  if (t.txt < 0x0200 || t.txt > t.vars || t.vars > t.ary || t.ary > t.end || t.end > 0xA000) return null;
  return t;
}

/** Parse the BASIC program at TXTTAB from a 64K RAM image. */
export function parseC64Basic(ram: Uint8Array, basic: CbmBasicDialect = BASIC_V2): BasicListingLine[] {
  const t = bounds(ram);
  if (!t || t.vars - t.txt < 2) return [];
  return listProgram(ram, t.txt, t.vars, t.vars + 2, basic);
}

/** Frames from `at` run unbroken to the top of BASIC's stack. */
function frameChain(ram: Uint8Array, at: number): boolean {
  let p = at;
  while (p < STACK_TOP) {
    if (ram[p] === TOK_FOR) p += FOR_FRAME;
    else if (ram[p] === TOK_GOSUB) p += GOSUB_FRAME;
    else return false;
  }
  return p === STACK_TOP;
}

/** The FOR frames on the 6502 stack, innermost first. BASIC's frames sit just
 *  under its two return addresses, ending at $01F9; the stack pointer isn't in
 *  memory, so take each frame that starts a chain of frames running unbroken up
 *  to there (stale frames below the live ones don't). */
export function* forFrames(ram: Uint8Array): Generator<number> {
  for (let at = 0x0100; at < STACK_TOP; at++) {
    if (ram[at] !== TOK_FOR || !frameChain(ram, at)) continue;
    yield at;
    at += FOR_FRAME - 1;
  }
}

/** The simple variables, the arrays, and the FOR loops in progress. */
export function parseC64BasicVariables(ram: Uint8Array, names: ControlNames = C64_CONTROL_NAMES): BasicVariable[] {
  const t = bounds(ram);
  return t ? listVariables(ram, t, names, ram, forFrames(ram)) : [];
}
