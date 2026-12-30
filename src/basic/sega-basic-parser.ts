/**
 * Sega SC-3000 BASIC listing parser: Level II, Level III and the SF-7000's Disk
 * BASIC, all by Mitec.
 *
 * A line is its length, its number (two bytes, low first), two zero bytes, the
 * tokenised text and a carriage return. The length counts the text alone, and a
 * length of zero ends the program. Spaces and numbers are kept as they were typed.
 *
 * The three have different keywords, and each keeps a table of its own in memory:
 * every name is followed by its token, and a zero ends the table. The names are
 * read from there, so a listing always speaks the dialect that is running. Where
 * the table is says which BASIC it is, and so where the program's address is kept.
 *
 * Layout found by typing programs into each BASIC and reading the memory back.
 */

import type { BasicListingLine } from './types.ts';

/** For each BASIC: where its keyword table is, and the pointer to its program. */
const DIALECTS: readonly { readonly table: number; readonly program: number }[] = [
  { table: 0x17C0, program: 0x8160 },   // Level III
  { table: 0x1780, program: 0xC07C },   // Level II
  { table: 0x84EE, program: 0x9954 },   // Disk BASIC 1.0 and 1.1
];

/** The first entry of each table: LIST for statements, ABS for functions. */
const FIRST_STATEMENT = [0x4C, 0x49, 0x53, 0x54, 0x82];
const FIRST_FUNCTION = [0x41, 0x42, 0x53, 0x80];
/** The function table is this close behind the other. */
const FUNCTIONS_WITHIN = 0x400;

const REM = 0x90;
/** The next byte is a function's token. */
const FUNCTION = 0x80;
const QUOTE = 0x22;
const RETURN = 0x0D;
const LINE_HEAD = 5;

const word = (mem: Uint8Array, addr: number): number => mem[addr] | (mem[addr + 1] << 8);
const startsAt = (mem: Uint8Array, addr: number, bytes: readonly number[]): boolean =>
  bytes.every((b, i) => mem[addr + i] === b);

function readNames(mem: Uint8Array, addr: number): Map<number, string> {
  const names = new Map<number, string>();
  let name = '';
  for (; addr < mem.length && mem[addr] !== 0; addr++) {
    const b = mem[addr];
    if (b < 0x80) { name += String.fromCharCode(b); continue; }
    // PRINT and ? share a token, as <> and >< do: LIST shows the first.
    if (!names.has(b)) names.set(b, name);
    name = '';
  }
  return names;
}

/** A character as it reads, or its code in braces when it is a graphic. */
const character = (b: number): string =>
  b >= 0x20 && b < 0x7F ? String.fromCharCode(b) : `{${b.toString(16).toUpperCase().padStart(2, '0')}}`;

/** Read the program in a 64K view of memory. Empty when no BASIC is running. */
export function parseSegaBasic(mem: Uint8Array): BasicListingLine[] {
  const dialect = DIALECTS.find(d => startsAt(mem, d.table, FIRST_STATEMENT));
  if (!dialect) return [];
  const statements = readNames(mem, dialect.table);
  let at = dialect.table;
  while (at < dialect.table + FUNCTIONS_WITHIN && !startsAt(mem, at, FIRST_FUNCTION)) at++;
  const functions = readNames(mem, at);

  const lines: BasicListingLine[] = [];
  let addr = word(mem, dialect.program);
  let previous = -1;
  while (addr + LINE_HEAD < mem.length && mem[addr] !== 0) {
    const lineNumber = word(mem, addr + 1);
    const start = addr + LINE_HEAD;
    const end = start + mem[addr];
    // Half-loaded or overwritten: show what is sound and no more.
    if (end >= mem.length || mem[end] !== RETURN || lineNumber <= previous) break;
    let text = '';
    let quoted = false;
    let remark = false;
    for (let i = start; i < end; i++) {
      const b = mem[i];
      if (b === QUOTE) quoted = !quoted;
      if (b < 0x80 || quoted || remark) text += character(b);
      else if (b === FUNCTION && i + 1 < end) text += functions.get(mem[++i]) ?? character(mem[i]);
      else text += statements.get(b) ?? character(b);
      if (b === REM && !quoted) remark = true;
    }
    lines.push({ lineNumber, text });
    previous = lineNumber;
    addr = end + 1;
  }
  return lines;
}
