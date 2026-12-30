/**
 * Commodore PET BASIC listing and variable-table parser.
 *
 * The first three BASICs are the 64's V2 (which came after them) with their
 * pointers elsewhere in zero page: $7A in BASIC 1, $28 in 2 and 4. The names and
 * tables are the same (`cbm-basic.ts`). BASIC 4 adds the disk commands, tokens
 * $CC to $DA, in the order of the table in its ROM; BASIC 1 lacks GO.
 */

import { forFrames } from './c64-basic-parser.ts';
import {
  listProgram, listVariables, readTables, V2_TOKENS, type CbmBasicDialect, type CbmBasicTables, type ControlNames,
} from './cbm-basic.ts';
import type { BasicListingLine, BasicVariable } from './types.ts';

export type PetBasicVersion = 1 | 2 | 4;

const V4_TOKENS: readonly string[] = [
  ...V2_TOKENS,
  'CONCAT', 'DOPEN', 'DCLOSE', 'RECORD', 'HEADER', 'COLLECT', 'BACKUP', 'COPY', 'APPEND', 'DSAVE', 'DLOAD',
  'CATALOG', 'RENAME', 'SCRATCH', 'DIRECTORY',
];

const NAMES: ControlNames = {
  13: 'return', 14: 'lower case', 17: 'down', 18: 'rvs on', 19: 'home', 20: 'del', 29: 'right',
  141: 'shift return', 142: 'graphics', 145: 'up', 146: 'rvs off', 147: 'clear', 148: 'inst', 157: 'left',
  160: 'shift space', 0x5C: '\\',
};

const DIALECTS: Readonly<Record<PetBasicVersion, CbmBasicDialect>> = {
  1: { tokens: V2_TOKENS.slice(0, -1), names: NAMES },
  2: { tokens: V2_TOKENS, names: NAMES },
  4: { tokens: V4_TOKENS, names: NAMES },
};

/** The pointers, if they describe a believable program; else null. */
function bounds(ram: Uint8Array, version: PetBasicVersion): CbmBasicTables | null {
  const t = readTables(ram, version === 1 ? 0x7A : 0x28);
  if (t.txt < 0x0200 || t.txt > t.vars || t.vars > t.ary || t.ary > t.end || t.end > ram.length) return null;
  return t;
}

/** Parse the BASIC program in the PET's 32K of RAM. */
export function parsePetBasic(ram: Uint8Array, version: PetBasicVersion): BasicListingLine[] {
  const t = bounds(ram, version);
  if (!t || t.vars - t.txt < 2) return [];
  return listProgram(ram, t.txt, t.vars, t.vars + 2, DIALECTS[version]);
}

/** The simple variables, the arrays, and the FOR loops in progress. */
export function parsePetBasicVariables(ram: Uint8Array, version: PetBasicVersion): BasicVariable[] {
  const t = bounds(ram, version);
  return t ? listVariables(ram, t, NAMES, ram, forFrames(ram)) : [];
}
