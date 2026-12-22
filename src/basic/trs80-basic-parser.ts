/**
 * TRS-80 Level II BASIC (and Model III BASIC, and the Disk BASICs built on
 * them) listing and variable-table parser.
 *
 * Level II is a Microsoft BASIC. Everything here was read off the ROMs and
 * checked against programs typed into them:
 *
 *   - The pointers: 40A4 the program (TXTTAB, 42E9 on a cassette Model I,
 *     43E9 on a Model III), 40F9 the simple variables, 40FB the arrays, 40FD
 *     the end of the arrays. The same addresses on both models.
 *   - A program line is a link to the next line, the line number, the body
 *     and a 00; a link of 0000 ends the program.
 *   - Only keywords are tokenised (80 END to FB '; the table is at 1650 in
 *     both ROMs). Numbers, line numbers after GOTO and everything else stay as
 *     typed. The tokeniser puts a colon before ELSE (3A 95) and stores ' as
 *     :REM' (3A 93 FB); LIST leaves both colons out, and so does this.
 *     The exponent operator is the character [ (token D1), which the Model I
 *     shows as an up arrow; it is listed as [, the key that types it.
 *   - A simple variable is its type (2 integer, 3 string, 4 single, 8
 *     double), the second letter of its name (00 for none), the first, then
 *     the value: an integer little-endian, a string's length and address, a
 *     single or double in Microsoft binary format (mantissa low byte first,
 *     the sign in the top bit of its high byte, the exponent last, excess 128).
 *   - An array is the type and name as above, the length of the rest, the
 *     number of dimensions, each dimension's element count (the last
 *     dimension first), then the elements.
 *
 * FOR loops live on the Z80 stack, not in the variable table, so there are
 * no for-next entries.
 */

import type { BasicListingLine, BasicVariable } from './types.ts';

const TXTTAB = 0x40A4;
const VARTAB = 0x40F9;
const ARYTAB = 0x40FB;
const STREND = 0x40FD;

/** Tokens 80-FB in order, as the ROMs' keyword table at 1650 has them. */
const KEYWORDS = [
  'END', 'FOR', 'RESET', 'SET', 'CLS', 'CMD', 'RANDOM', 'NEXT',
  'DATA', 'INPUT', 'DIM', 'READ', 'LET', 'GOTO', 'RUN', 'IF',
  'RESTORE', 'GOSUB', 'RETURN', 'REM', 'STOP', 'ELSE', 'TRON', 'TROFF',
  'DEFSTR', 'DEFINT', 'DEFSNG', 'DEFDBL', 'LINE', 'EDIT', 'ERROR', 'RESUME',
  'OUT', 'ON', 'OPEN', 'FIELD', 'GET', 'PUT', 'CLOSE', 'LOAD',
  'MERGE', 'NAME', 'KILL', 'LSET', 'RSET', 'SAVE', 'SYSTEM', 'LPRINT',
  'DEF', 'POKE', 'PRINT', 'CONT', 'LIST', 'LLIST', 'DELETE', 'AUTO',
  'CLEAR', 'CLOAD', 'CSAVE', 'NEW', 'TAB(', 'TO', 'FN', 'USING',
  'VARPTR', 'USR', 'ERL', 'ERR', 'STRING$', 'INSTR', 'POINT', 'TIME$',
  'MEM', 'INKEY$', 'THEN', 'NOT', 'STEP', '+', '-', '*',
  '/', '[', 'AND', 'OR', '>', '=', '<', 'SGN',
  'INT', 'ABS', 'FRE', 'INP', 'POS', 'SQR', 'RND', 'LOG',
  'EXP', 'COS', 'SIN', 'TAN', 'ATN', 'PEEK', 'CVI', 'CVS',
  'CVD', 'EOF', 'LOC', 'LOF', 'MKI$', 'MKS$', 'MKD$', 'CINT',
  'CSNG', 'CDBL', 'FIX', 'LEN', 'STR$', 'VAL', 'ASC', 'CHR$',
  'LEFT$', 'RIGHT$', 'MID$', "'",
] as const;

const TOKEN_ELSE = 0x95;
const TOKEN_REM = 0x93;
const TOKEN_APOSTROPHE = 0xFB;

const word = (mem: Uint8Array, addr: number): number => mem[addr] | (mem[addr + 1] << 8);

function detokenizeLine(mem: Uint8Array, start: number, end: number): string {
  let text = '';
  let quoted = false;
  for (let addr = start; addr < end; addr++) {
    const b = mem[addr];
    if (!quoted && b === 0x3A && mem[addr + 1] === TOKEN_ELSE) continue;
    if (!quoted && b === 0x3A && mem[addr + 1] === TOKEN_REM && mem[addr + 2] === TOKEN_APOSTROPHE) {
      text += "'";
      addr += 2;
      continue;
    }
    if (b === 0x22) quoted = !quoted;
    if (b < 0x80 || quoted) { text += String.fromCharCode(b); continue; }
    text += KEYWORDS[b - 0x80] ?? `{${b.toString(16).toUpperCase()}}`;
  }
  return text;
}

/** Detokenise the program in `mem`, a 64K view of the address space. */
export function parseTrs80Basic(mem: Uint8Array): BasicListingLine[] {
  if (mem.length < 0x10000) return [];
  const start = word(mem, TXTTAB);
  const vartab = word(mem, VARTAB);
  if (start < 0x4000 || start > vartab) return [];

  const lines: BasicListingLine[] = [];
  let addr = start;
  while (addr + 4 <= vartab && lines.length < 20000) {
    const next = word(mem, addr);
    if (next === 0) break;
    // A link must move forward and land just after its own line's 00.
    if (next <= addr + 4 || next > vartab || mem[next - 1] !== 0) break;
    lines.push({ lineNumber: word(mem, addr + 2), text: detokenizeLine(mem, addr + 4, next - 1) });
    addr = next;
  }
  return lines;
}

// ── Numbers ────────────────────────────────────────────────────────────────

/** A Microsoft binary format number of `size` bytes as Level II prints it:
 *  6 significant digits for a single and 16 for a double, leading zero
 *  dropped, and E (single) or D (double) notation from 10^digits up or below
 *  .01 (PRINT 999999 → 999999, 1E6 → 1E+06, 1/100 → .01, 1/1000 → 1E-03). */
export function formatTrs80Float(mem: Uint8Array, addr: number, size: 4 | 8): string {
  const exp = mem[addr + size - 1];
  if (exp === 0) return '0';
  const high = mem[addr + size - 2];
  let mant = high | 0x80;
  for (let i = size - 3; i >= 0; i--) mant = mant * 256 + mem[addr + i];
  const value = mant / Math.pow(2, 8 * (size - 1)) * Math.pow(2, exp - 128);
  const sign = (high & 0x80) !== 0 ? '-' : '';
  const digits = size === 4 ? 6 : 16;
  const abs = Number(value.toPrecision(digits));
  const power = Math.floor(Math.log10(abs));
  if (power >= digits || power < -2) {
    const [m, e] = abs.toExponential(digits - 1).split('e');
    const p = Number(e);
    return `${sign}${m.replace(/\.?0+$/, '')}${size === 4 ? 'E' : 'D'}${p < 0 ? '-' : '+'}${String(Math.abs(p)).padStart(2, '0')}`;
  }
  return sign + abs.toString().replace(/^0\./, '.');
}

// ── Variables ──────────────────────────────────────────────────────────────

const TYPES: Record<number, { suffix: string; size: number }> = {
  0x02: { suffix: '%', size: 2 },
  0x03: { suffix: '$', size: 3 },
  0x04: { suffix: '!', size: 4 },
  0x08: { suffix: '#', size: 8 },
};

/** The name at `addr` (second letter, then first) with its type suffix. A
 *  single shows no suffix, as LIST shows a variable typed by default. */
function variableName(mem: Uint8Array, addr: number, type: number): string {
  const second = mem[addr];
  const first = String.fromCharCode(mem[addr + 1]);
  const suffix = type === 0x04 ? '' : TYPES[type].suffix;
  return first + (second ? String.fromCharCode(second) : '') + suffix;
}

function readValue(mem: Uint8Array, addr: number, type: number): string {
  switch (type) {
    case 0x02: { const v = word(mem, addr); return String(v >= 0x8000 ? v - 0x10000 : v); }
    case 0x03: {
      const len = mem[addr];
      const at = word(mem, addr + 1);
      return at + len <= mem.length ? String.fromCharCode(...mem.subarray(at, at + len)) : '';
    }
    default: return formatTrs80Float(mem, addr, type === 0x08 ? 8 : 4);
  }
}

/** The simple variables and arrays in `mem`, a 64K view of the address space. */
export function parseTrs80BasicVariables(mem: Uint8Array): BasicVariable[] {
  if (mem.length < 0x10000) return [];
  const vartab = word(mem, VARTAB);
  const arytab = word(mem, ARYTAB);
  const strend = word(mem, STREND);
  if (vartab < 0x4000 || vartab > arytab || arytab > strend) return [];

  const vars: BasicVariable[] = [];
  let addr = vartab;
  while (addr + 3 <= arytab) {
    const type = mem[addr];
    const info = TYPES[type];
    if (!info || addr + 3 + info.size > arytab) return vars;
    vars.push({
      name: variableName(mem, addr + 1, type),
      kind: type === 0x03 ? 'string' : 'number',
      value: readValue(mem, addr + 3, type),
    });
    addr += 3 + info.size;
  }

  addr = arytab;
  while (addr + 6 <= strend) {
    const type = mem[addr];
    if (!TYPES[type]) return vars;
    const rest = word(mem, addr + 3);
    const body = addr + 5;
    const dims = mem[body];
    if (dims === 0 || rest < 1 + dims * 2 || body + rest > strend) return vars;
    const bounds: number[] = [];
    for (let i = 0; i < dims; i++) bounds.push(word(mem, body + 1 + i * 2) - 1);
    vars.push({ name: `${variableName(mem, addr + 1, type)}(${bounds.reverse().join(',')})`, kind: 'array' });
    addr = body + rest;
  }
  return vars;
}
