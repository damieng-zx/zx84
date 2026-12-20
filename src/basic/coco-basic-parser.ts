/**
 * TRS-80 Color Computer BASIC listing and variable-table parser: Color BASIC
 * 1.2/1.3, Extended Color BASIC 1.1 and Disk Extended Color BASIC 1.1.
 *
 * These are Microsoft BASICs on a big-endian CPU. Everything here was read
 * off a running machine with all three ROMs and checked against LIST and
 * PRINT:
 *
 *   - The pointers, all big-endian: $19 the program (TXTTAB), $1B the simple
 *     variables, $1D the arrays, $1F the end of the arrays.
 *   - A program line is a link to the next line, the line number, the body
 *     and a 00; a link of 0000 ends the program.
 *   - The keywords: each ROM puts its tables in the command table at $0120
 *     (a count and dictionary for statements, the same for functions, ten
 *     bytes a ROM). Statements number on from $80 across the ROMs: Color BASIC
 *     $80-$B4, Extended $B5-$CD, Disk $CE-$E1. Functions are $FF and a second
 *     byte numbered the same way: Color $80-$93, Extended $94-$A1, Disk
 *     $A2-$A7. A dictionary word ends at the byte with its top bit set.
 *   - GOTO and GOSUB are GO then TO or SUB, two tokens, listed as one word.
 *   - The tokeniser puts a colon before ELSE ($3A $84) and before ' ($3A $83);
 *     LIST leaves both colons out, and so does this.
 *   - A simple variable is two name bytes (the second $00 for a one-letter
 *     name; bit 7 of the second set for a string) and five value bytes: a
 *     number's exponent (excess 128, 0 for zero) then four mantissa bytes,
 *     high first, the sign in the top bit of the first; a string's length, a
 *     spare byte, its address and a spare byte.
 *   - An array is the name as above, its total length, the number of
 *     dimensions, each dimension's element count (the last dimension first),
 *     then five bytes an element.
 *
 * FOR loops live on the 6809 stack, not in the variable table, so there are
 * no for-next entries.
 */

import type { BasicListingLine, BasicVariable } from './types.ts';

const TXTTAB = 0x19;
const VARTAB = 0x1B;
const ARYTAB = 0x1D;
const ARYEND = 0x1F;

/** Statement tokens from $80: Color BASIC, then Extended, then Disk. */
const STATEMENTS = [
  // Color BASIC ($80-$B4)
  'FOR', 'GO', 'REM', "'", 'ELSE', 'IF', 'DATA', 'PRINT', 'ON', 'INPUT', 'END', 'NEXT',
  'DIM', 'READ', 'RUN', 'RESTORE', 'RETURN', 'STOP', 'POKE', 'CONT', 'LIST', 'CLEAR',
  'NEW', 'CLOAD', 'CSAVE', 'OPEN', 'CLOSE', 'LLIST', 'SET', 'RESET', 'CLS', 'MOTOR',
  'SOUND', 'AUDIO', 'EXEC', 'SKIPF', 'TAB(', 'TO', 'SUB', 'THEN', 'NOT', 'STEP', 'OFF',
  '+', '-', '*', '/', '^', 'AND', 'OR', '>', '=', '<',
  // Extended Color BASIC ($B5-$CD)
  'DEL', 'EDIT', 'TRON', 'TROFF', 'DEF', 'LET', 'LINE', 'PCLS', 'PSET', 'PRESET',
  'SCREEN', 'PCLEAR', 'COLOR', 'CIRCLE', 'PAINT', 'GET', 'PUT', 'DRAW', 'PCOPY',
  'PMODE', 'PLAY', 'DLOAD', 'RENUM', 'FN', 'USING',
  // Disk Extended Color BASIC ($CE-$E1)
  'DIR', 'DRIVE', 'FIELD', 'FILES', 'KILL', 'LOAD', 'LSET', 'MERGE', 'RENAME', 'RSET',
  'SAVE', 'WRITE', 'VERIFY', 'UNLOAD', 'DSKINI', 'BACKUP', 'COPY', 'DSKI$', 'DSKO$', 'DOS',
] as const;

/** Function tokens, $FF then $80 on: Color BASIC, then Extended, then Disk. */
const FUNCTIONS = [
  // Color BASIC ($80-$93)
  'SGN', 'INT', 'ABS', 'USR', 'RND', 'SIN', 'PEEK', 'LEN', 'STR$', 'VAL', 'ASC', 'CHR$',
  'EOF', 'JOYSTK', 'LEFT$', 'RIGHT$', 'MID$', 'POINT', 'INKEY$', 'MEM',
  // Extended Color BASIC ($94-$A1)
  'ATN', 'COS', 'TAN', 'EXP', 'FIX', 'LOG', 'POS', 'SQR', 'HEX$', 'VARPTR', 'INSTR',
  'TIMER', 'PPOINT', 'STRING$',
  // Disk Extended Color BASIC ($A2-$A7)
  'CVN', 'FREE', 'LOC', 'LOF', 'MKN$', 'AS',
] as const;

// Dragon Extended BASIC has a single dictionary. Compare LIST on the
// original ROM and https://archive.worldofdragon.org/index.php?title=Tokens
const DRAGON_STATEMENTS = [
  'FOR', 'GO', 'REM', "'", 'ELSE', 'IF', 'DATA', 'PRINT', 'ON', 'INPUT', 'END', 'NEXT',
  'DIM', 'READ', 'LET', 'RUN', 'RESTORE', 'RETURN', 'STOP', 'POKE', 'CONT', 'LIST',
  'CLEAR', 'NEW', 'DEF', 'CLOAD', 'CSAVE', 'OPEN', 'CLOSE', 'LLIST', 'SET', 'RESET',
  'CLS', 'MOTOR', 'SOUND', 'AUDIO', 'EXEC', 'SKIPF', 'DEL', 'EDIT', 'TRON', 'TROFF',
  'LINE', 'PCLS', 'PSET', 'PRESET', 'SCREEN', 'PCLEAR', 'COLOR', 'CIRCLE', 'PAINT',
  'GET', 'PUT', 'DRAW', 'PCOPY', 'PMODE', 'PLAY', 'DLOAD', 'RENUM', 'TAB(', 'TO',
  'SUB', 'FN', 'THEN', 'NOT', 'STEP', 'OFF', '+', '-', '*', '/', '^', 'AND', 'OR',
  '>', '=', '<', 'USING',
] as const;
const DRAGON_FUNCTIONS = [
  'SGN', 'INT', 'ABS', 'POS', 'RND', 'SQR', 'LOG', 'EXP', 'SIN', 'COS', 'TAN', 'ATN',
  'PEEK', 'LEN', 'STR$', 'VAL', 'ASC', 'CHR$', 'EOF', 'JOYSTK', 'FIX', 'HEX$', 'LEFT$',
  'RIGHT$', 'MID$', 'POINT', 'INKEY$', 'MEM', 'VARPTR', 'INSTR', 'TIMER', 'PPOINT',
  'STRING$', 'USR',
] as const;

// DragonDOS 1.0 extends the two dictionaries at $DED4 and $DEBB.
const DOS_STATEMENTS = [
  ...DRAGON_STATEMENTS,
  'AUTO', 'BACKUP', 'BEEP', 'BOOT', 'CHAIN', 'COPY', 'CREATE', 'DIR', 'DRIVE',
  'DSKINIT', 'FREAD', 'FWRITE', 'ERROR', 'KILL', 'LOAD', 'MERGE', 'PROTECT',
  'WAIT', 'RENAME', 'SAVE', 'SREAD', 'SWRITE', 'VERIFY', 'FROM', 'FLREAD', 'SWAP',
];
const DOS_FUNCTIONS = [...DRAGON_FUNCTIONS, 'LOF', 'FREE', 'ERL', 'ERR', 'HIMEM', 'LOC', 'FRE$'];

const TOKEN_APOSTROPHE = 0x83;
const TOKEN_ELSE = 0x84;
const FUNCTION_PREFIX = 0xFF;

const word = (mem: Uint8Array, addr: number): number => (mem[addr] << 8) | mem[addr + 1];

const hexToken = (b: number): string => `{${b.toString(16).toUpperCase().padStart(2, '0')}}`;

function detokenizeLine(mem: Uint8Array, start: number, end: number, statements: readonly string[], functions: readonly string[]): string {
  let text = '';
  let quoted = false;
  let comment = false;
  for (let addr = start; addr < end; addr++) {
    const b = mem[addr];
    if (comment || quoted || b < 0x80) {
      if (!comment && !quoted && b === 0x3A && (mem[addr + 1] === TOKEN_ELSE || mem[addr + 1] === TOKEN_APOSTROPHE)) continue;
      if (b === 0x22 && !comment) quoted = !quoted;
      text += String.fromCharCode(b);
      continue;
    }
    if (b === FUNCTION_PREFIX) {
      if (++addr >= end) { text += hexToken(FUNCTION_PREFIX); break; }
      const f = mem[addr];
      text += (f >= 0x80 ? functions[f - 0x80] : undefined) ?? hexToken(FUNCTION_PREFIX) + hexToken(f);
      continue;
    }
    // REM and ' end the tokenised part of a line: what follows stays as typed.
    if (b === 0x82 || b === TOKEN_APOSTROPHE) comment = true;
    text += statements[b - 0x80] ?? hexToken(b);
  }
  return text;
}

/** Detokenise the program in `ram`, the 64K of RAM (BASIC lives below $8000). */
export function parseCocoBasic(ram: Uint8Array): BasicListingLine[] {
  return parseListing(ram, STATEMENTS, FUNCTIONS);
}

export function parseDragonBasic(ram: Uint8Array, dos = false, limit = 0x8000): BasicListingLine[] {
  return parseListing(ram, dos ? DOS_STATEMENTS : DRAGON_STATEMENTS, dos ? DOS_FUNCTIONS : DRAGON_FUNCTIONS, limit);
}

function parseListing(ram: Uint8Array, statements: readonly string[], functions: readonly string[], limit = 0x8000): BasicListingLine[] {
  if (ram.length < 0x8000) return [];
  const start = word(ram, TXTTAB);
  const vartab = word(ram, VARTAB);
  if (start < 0x0400 || start > vartab || vartab >= Math.min(limit, ram.length)) return [];

  const lines: BasicListingLine[] = [];
  let addr = start;
  while (addr + 4 <= vartab && lines.length < 20000) {
    const next = word(ram, addr);
    if (next === 0) break;
    // A link must move forward and land just after its own line's 00.
    if (next <= addr + 4 || next > vartab || ram[next - 1] !== 0) break;
    lines.push({ lineNumber: word(ram, addr + 2), text: detokenizeLine(ram, addr + 4, next - 1, statements, functions) });
    addr = next;
  }
  return lines;
}

// ── Numbers ────────────────────────────────────────────────────────────────

/** A five-byte number as PRINT shows it: 9 significant digits, the leading
 *  zero dropped, E notation from 1E+09 up and below .01, two exponent digits
 *  (PRINT 123456789 → 123456789, 1234567890 → 1.23456789E+09, .001 → 1E-03,
 *  1/3 → .333333333). */
export function formatCocoNumber(mem: Uint8Array, addr: number): string {
  const exp = mem[addr];
  if (exp === 0) return '0';
  const high = mem[addr + 1];
  const mant = (((high | 0x80) << 24) >>> 0) + (mem[addr + 2] << 16) + (mem[addr + 3] << 8) + mem[addr + 4];
  const value = mant / 2 ** 32 * 2 ** (exp - 128);
  const sign = (high & 0x80) !== 0 ? '-' : '';
  const abs = Number(value.toPrecision(9));
  const power = Math.floor(Math.log10(abs));
  if (power >= 9 || power < -2) {
    const [m, e] = abs.toExponential(8).split('e');
    const p = Number(e);
    return `${sign}${m.replace(/\.?0+$/, '')}E${p < 0 ? '-' : '+'}${String(Math.abs(p)).padStart(2, '0')}`;
  }
  return sign + abs.toString().replace(/^0\./, '.');
}

// ── Variables ──────────────────────────────────────────────────────────────

const VALUE_SIZE = 5;

function variableName(mem: Uint8Array, addr: number): { name: string; string: boolean } {
  const first = String.fromCharCode(mem[addr] & 0x7F);
  const second = mem[addr + 1] & 0x7F;
  const string = (mem[addr + 1] & 0x80) !== 0;
  return { name: first + (second ? String.fromCharCode(second) : '') + (string ? '$' : ''), string };
}

function stringValue(mem: Uint8Array, addr: number): string {
  const len = mem[addr];
  const at = word(mem, addr + 2);
  return at + len <= mem.length ? String.fromCharCode(...mem.subarray(at, at + len)) : '';
}

/** The simple variables and arrays in `mem`, the Dragon or CoCo RAM
 *  (a string's text can sit anywhere in RAM). */
export function parseCocoBasicVariables(mem: Uint8Array, limit = 0x8000): BasicVariable[] {
  if (mem.length < 0x8000) return [];
  const vartab = word(mem, VARTAB);
  const arytab = word(mem, ARYTAB);
  const aryend = word(mem, ARYEND);
  if (vartab < 0x0400 || vartab > arytab || arytab > aryend || aryend >= Math.min(limit, mem.length)) return [];

  const vars: BasicVariable[] = [];
  for (let addr = vartab; addr + 2 + VALUE_SIZE <= arytab; addr += 2 + VALUE_SIZE) {
    const { name, string } = variableName(mem, addr);
    vars.push({
      name,
      kind: string ? 'string' : 'number',
      value: string ? stringValue(mem, addr + 2) : formatCocoNumber(mem, addr + 2),
    });
  }

  let addr = arytab;
  while (addr + 7 <= aryend) {
    const { name } = variableName(mem, addr);
    const length = word(mem, addr + 2);
    const dims = mem[addr + 4];
    if (dims === 0 || length < 5 + dims * 2 || addr + length > aryend) break;
    const bounds: number[] = [];
    for (let i = 0; i < dims; i++) bounds.push(word(mem, addr + 5 + i * 2) - 1);
    vars.push({ name: `${name}(${bounds.reverse().join(',')})`, kind: 'array' });
    addr += length;
  }
  return vars;
}
