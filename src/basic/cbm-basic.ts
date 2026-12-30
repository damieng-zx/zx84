/**
 * What every Commodore BASIC keeps in the same shape, from the 64's V2 to the
 * Plus/4's 3.5 and the 128's 7.0: the program lines, the variable and array
 * tables, the 5-byte floats and the FOR frames. A version's own parser supplies
 * its keywords, what it calls its control codes, and where its tables are.
 *
 * A program line is a link to the next line (2 bytes, zero at the end), the
 * line number (2 bytes), then tokens up to a zero byte. REM keeps the rest of
 * its line as typed, DATA the rest of its statement, and a quoted string is
 * never tokenised. $FF is pi.
 *
 * A simple variable is 7 bytes: two name characters whose bit 7 gives the type
 * (neither set = real, only the second = string, both = integer, only the
 * first = a DEF FN), then 5 value bytes — a real is a 5-byte float, an
 * integer is a big-endian word, a string is its length and a pointer. An
 * array is its name, the offset to the next array, the dimension count, each
 * dimension's size (big-endian, last subscript first) and then the elements.
 *
 * A FOR loop is an 18-byte frame led by the token $81: variable address, STEP,
 * its sign, the TO limit, line, text pointer.
 */

import type { BasicListingLine, BasicVariable } from './types.ts';

export const TOK_FOR = 0x81;
const TOK_DATA = 0x83;
export const TOK_GOSUB = 0x8D;
const TOK_REM = 0x8F;
const TOK_PI = 0xFF;

/** Bytes in a FOR frame, and in a GOSUB (or DO) frame. */
export const FOR_FRAME = 18;
export const GOSUB_FRAME = 5;

const MAX_LINES = 20000;
const MAX_VARS = 512;

/** BASIC V2's keywords, $80-$CB. The later versions start with the same ones. */
export const V2_TOKENS: readonly string[] = [
  'END', 'FOR', 'NEXT', 'DATA', 'INPUT#', 'INPUT', 'DIM', 'READ', 'LET', 'GOTO', 'RUN', 'IF',
  'RESTORE', 'GOSUB', 'RETURN', 'REM', 'STOP', 'ON', 'WAIT', 'LOAD', 'SAVE', 'VERIFY', 'DEF',
  'POKE', 'PRINT#', 'PRINT', 'CONT', 'LIST', 'CLR', 'CMD', 'SYS', 'OPEN', 'CLOSE', 'GET', 'NEW',
  'TAB(', 'TO', 'FN', 'SPC(', 'THEN', 'NOT', 'STEP', '+', '-', '*', '/', '^', 'AND', 'OR', '>',
  '=', '<', 'SGN', 'INT', 'ABS', 'USR', 'FRE', 'POS', 'SQR', 'RND', 'LOG', 'EXP', 'COS', 'SIN',
  'TAN', 'ATN', 'PEEK', 'LEN', 'STR$', 'VAL', 'ASC', 'CHR$', 'LEFT$', 'RIGHT$', 'MID$', 'GO',
];

/** BASIC 3.5's keywords, $80-$FD. 7.0 has the same ones but for $CE, which it
 *  makes an escape. */
export const V3_5_TOKENS: readonly string[] = [
  ...V2_TOKENS,
  'RGR', 'RCLR', 'RLUM', 'JOY', 'RDOT', 'DEC', 'HEX$', 'ERR$', 'INSTR', 'ELSE', 'RESUME',
  'TRAP', 'TRON', 'TROFF', 'SOUND', 'VOL', 'AUTO', 'PUDEF', 'GRAPHIC', 'PAINT', 'CHAR', 'BOX',
  'CIRCLE', 'GSHAPE', 'SSHAPE', 'DRAW', 'LOCATE', 'COLOR', 'SCNCLR', 'SCALE', 'HELP', 'DO', 'LOOP',
  'EXIT', 'DIRECTORY', 'DSAVE', 'DLOAD', 'HEADER', 'SCRATCH', 'COLLECT', 'COPY', 'RENAME',
  'BACKUP', 'DELETE', 'RENUMBER', 'KEY', 'MONITOR', 'USING', 'UNTIL', 'WHILE',
];

/** What a machine calls its control codes, by code. */
export type ControlNames = Readonly<Record<number, string | undefined>>;

/** One version of BASIC, for listing its programs. */
export interface CbmBasicDialect {
  /** Keywords from token $80 up. */
  tokens: readonly string[];
  /** Tokens that take a second byte, each with the keywords for second bytes
   *  from $02 up (an empty name is an unused slot). */
  escapes?: Readonly<Record<number, readonly string[]>>;
  names: ControlNames;
}

export const word = (mem: Uint8Array, addr: number): number => mem[addr] | (mem[addr + 1] << 8);

const hexByte = (b: number): string => `{$${b.toString(16).padStart(2, '0')}}`;

/** A character of a quoted string or REM, as text. */
export function petscii(b: number, names: ControlNames): string {
  if (b >= 0x20 && b <= 0x5B) return String.fromCharCode(b);
  if (b === 0x5C) return names[b] ?? '£';      // the PET has a backslash there
  if (b === 0x5D) return ']';
  if (b === 0x5E) return '↑';
  if (b === 0x5F) return '←';
  const name = names[b];
  return name ? `{${name}}` : hexByte(b);
}

/** Detokenise one line body (up to, not including, its terminating zero). */
function detokenizeLine(mem: Uint8Array, start: number, end: number, basic: CbmBasicDialect): string {
  const { tokens, escapes, names } = basic;
  let text = '';
  let quoted = false;
  let literal = false;     // after REM: the rest of the line; after DATA: to the colon
  let toColon = false;
  for (let addr = start; addr < end; addr++) {
    const b = mem[addr];
    if (b === 0x22) quoted = !quoted;
    if (quoted || literal) {
      if (literal && !quoted && toColon && b === 0x3A) { literal = false; toColon = false; text += ':'; continue; }
      text += b === 0x22 ? '"' : petscii(b, names);
      continue;
    }
    if (b === TOK_PI) { text += 'π'; continue; }
    const seconds = escapes?.[b];
    if (seconds) {
      if (addr + 1 >= end) { text += hexByte(b); continue; }
      const second = mem[++addr];
      text += seconds[second - 2] || hexByte(b) + hexByte(second);
      continue;
    }
    if (b >= 0x80 && b < 0x80 + tokens.length) {
      text += tokens[b - 0x80];
      if (b === TOK_REM) literal = true;
      else if (b === TOK_DATA) { literal = true; toColon = true; }
      continue;
    }
    text += b >= 0x20 && b < 0x80 ? petscii(b, names) : hexByte(b);
  }
  return text;
}

/** The program from `start`, a line at a time to its zero link. No line starts
 *  within 4 bytes of `end`, and no link points past `lastLink`. */
export function listProgram(
  ram: Uint8Array, start: number, end: number, lastLink: number, basic: CbmBasicDialect,
): BasicListingLine[] {
  const lines: BasicListingLine[] = [];
  let addr = start;
  for (let guard = 0; guard < MAX_LINES && addr + 4 <= end; guard++) {
    const next = word(ram, addr);
    if (next === 0 || next <= addr + 4 || next > lastLink) break;
    // The body ends at its zero byte, which is the byte before the next link.
    lines.push({ lineNumber: word(ram, addr + 2), text: detokenizeLine(ram, addr + 4, next - 1, basic) });
    addr = next;
  }
  return lines;
}

/** The tables' pointers, wherever a version keeps them. */
export interface CbmBasicTables {
  /** Start of the program. */
  txt: number;
  /** Start of the simple variables. */
  vars: number;
  /** Their end = start of the arrays. */
  ary: number;
  /** End of the arrays. */
  end: number;
}

/** The four pointers from `at`, one after another ($2B on most, $2D on the 128). */
export function readTables(ram: Uint8Array, at: number): CbmBasicTables {
  return { txt: word(ram, at), vars: word(ram, at + 2), ary: word(ram, at + 4), end: word(ram, at + 6) };
}

// ── Numbers ────────────────────────────────────────────────────────────────

/** A BASIC float (exponent byte, then four mantissa bytes with the sign in bit 7 of the first), as BASIC prints it. */
export function formatCbmFloat(mem: Uint8Array, addr: number): string {
  const exp = mem[addr];
  if (exp === 0) return '0';
  const negative = (mem[addr + 1] & 0x80) !== 0;
  const mant = ((mem[addr + 1] | 0x80) * 0x1000000 + (mem[addr + 2] << 16) + (mem[addr + 3] << 8) + mem[addr + 4]) / 0x100000000;
  const value = mant * Math.pow(2, exp - 128);
  const sign = negative ? '-' : '';
  // Round to the nine significant digits BASIC prints first: .01 is stored a hair under .01.
  const abs = Number(Math.abs(value).toPrecision(9));
  // BASIC goes scientific outside 0.01..999999999.
  if (abs >= 1e9 || abs < 0.01) {
    const [m, e] = abs.toExponential(8).split('e');
    const digits = m.replace(/\.?0+$/, '');
    const power = Number(e);
    return `${sign}${digits}E${power < 0 ? '-' : '+'}${Math.abs(power).toString().padStart(2, '0')}`;
  }
  const fixed = abs.toString();
  return sign + fixed.replace(/^0\./, '.');
}

// ── Variables ──────────────────────────────────────────────────────────────

function varName(ram: Uint8Array, addr: number): { name: string; kind: 'real' | 'string' | 'int' | 'fn' } {
  const a = ram[addr];
  const c = ram[addr + 1];
  const kind = (a & 0x80) !== 0 ? ((c & 0x80) !== 0 ? 'int' : 'fn') : ((c & 0x80) !== 0 ? 'string' : 'real');
  const second = c & 0x7F;
  const name = String.fromCharCode(a & 0x7F) + (second ? String.fromCharCode(second) : '')
    + (kind === 'string' ? '$' : kind === 'int' ? '%' : '');
  return { name, kind };
}

/** A string variable's text: its descriptor at `addr` (length, pointer). */
function stringValue(ram: Uint8Array, addr: number, names: ControlNames): string {
  const len = ram[addr];
  const ptr = word(ram, addr + 1);
  if (ptr + len > ram.length) return '';
  let s = '';
  for (let i = 0; i < len; i++) s += petscii(ram[ptr + i], names);
  return s;
}

/**
 * The simple variables, the arrays, and the FOR loops in progress.
 *
 * `ram` is the 64K the variables are in; `frames` are the FOR frames, innermost
 * first, as addresses in `stack` (the 128 keeps those in its other 64K).
 */
export function listVariables(
  ram: Uint8Array, t: CbmBasicTables, names: ControlNames, stack: Uint8Array, frames: Iterable<number>,
): BasicVariable[] {
  const vars: BasicVariable[] = [];

  for (let addr = t.vars; addr + 7 <= t.ary && vars.length < MAX_VARS; addr += 7) {
    const { name, kind } = varName(ram, addr);
    if (kind === 'fn') continue;
    if (kind === 'string') vars.push({ name, kind: 'string', value: stringValue(ram, addr + 2, names) });
    else if (kind === 'int') {
      const v = (ram[addr + 2] << 8) | ram[addr + 3];
      vars.push({ name, kind: 'number', value: String(v >= 0x8000 ? v - 0x10000 : v) });
    } else vars.push({ name, kind: 'number', value: formatCbmFloat(ram, addr + 2) });
  }

  for (let addr = t.ary; addr + 7 <= t.end && vars.length < MAX_VARS;) {
    const { name, kind } = varName(ram, addr);
    const next = addr + word(ram, addr + 2);
    const dims = ram[addr + 4];
    if (dims === 0 || next <= addr + 5 + dims * 2 || next > t.end) break;
    const extents: number[] = [];
    for (let d = 0; d < dims; d++) {
      const o = addr + 5 + d * 2;
      extents.push(Math.max(0, ((ram[o] << 8) | ram[o + 1]) - 1));
    }
    vars.push({ name: `${name}(${extents.reverse().join(',')})`, kind: 'array' });
    addr = next;
    if (kind === 'fn') break;
  }

  for (const at of frames) {
    if (vars.length >= MAX_VARS) break;
    // The frame names its variable by the address of its value: name two bytes below.
    const value = word(stack, at + 1);
    if (value < t.vars + 2 || value + 5 > t.ary) continue;
    // STEP is held with an explicit leading 1 and its sign in a byte of its own.
    const step = formatCbmFloat(stack, at + 3);
    vars.push({
      name: varName(ram, value - 2).name, kind: 'for-next', value: formatCbmFloat(ram, value),
      detail: `TO ${formatCbmFloat(stack, at + 9)} STEP ${stack[at + 8] >= 0x80 ? '-' : ''}${step.replace(/^-/, '')}`,
    });
  }
  return vars;
}
