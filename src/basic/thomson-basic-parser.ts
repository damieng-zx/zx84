/**
 * Thomson BASIC 1.0 listing and variable-table parser: the MO5's, in its ROM,
 * and the TO7/70's cartridge, both with Disk BASIC's words.
 *
 * These are Microsoft BASICs on a big-endian CPU. Everything here was read
 * off the running machines and checked against LIST and PRINT:
 *
 *   - The pointers. MO5: $2113 the program, $2115 the variables, $2117 their
 *     end. TO7/70: $611C the program, $611E the variables, $6120 the arrays,
 *     $6122 their end.
 *   - A program line is a link to the next line, the line number, the body
 *     and a 00; a link of 0000 ends the program.
 *   - Both number their words alike: statements from $80, functions $FF and
 *     then from $80. The MO5 has no double precision and leaves gaps. Disk
 *     BASIC's words follow in each table.
 *   - GOTO and GOSUB are GO then TO or SUB. The tokeniser puts a colon before
 *     ELSE and before ', and LIST leaves both out.
 *   - A variable is a byte, its name and its value. The byte's high half is the
 *     size of the value: 2 an integer, 3 a string (length, address), 4 a single
 *     and 8 a double (exponent, excess 128, 0 for zero; then the mantissa, high
 *     byte first, the sign in its top bit). Its low half is the name's length,
 *     which the TO7/70 counts from 0.
 *   - The MO5 keeps arrays among the variables, with the top bit of that byte
 *     set. After the name comes the length of the rest, the number of
 *     dimensions, each one's element count, the last dimension first, and the
 *     elements. The TO7/70's length counts itself too.
 *   - An accented letter is three bytes: $16, a letter for the accent, and the
 *     letter it goes on.
 *   - A function that DEF FN made has the top bit of its name's first letter
 *     set, and the value is where its text is.
 */

import type { BasicListingLine, BasicVariable } from './types.ts';

export type ThomsonBasic = 'mo5' | 'to770';

interface Layout {
  readonly program: number;
  readonly variables: number;
  /** Null where the arrays are among the variables. */
  readonly arrays: number | null;
  readonly end: number;
  /** BASIC's RAM. */
  readonly from: number;
  readonly to: number;
  /** What the name length and an array's length leave out. */
  readonly nameExtra: number;
  readonly arrayExtra: number;
}

const LAYOUTS: Readonly<Record<ThomsonBasic, Layout>> = {
  mo5: {
    program: 0x2113, variables: 0x2115, arrays: null, end: 0x2117,
    from: 0x2200, to: 0xA000, nameExtra: 0, arrayExtra: 2,
  },
  to770: {
    program: 0x611C, variables: 0x611E, arrays: 0x6120, end: 0x6122,
    from: 0x6200, to: 0xE000, nameExtra: 1, arrayExtra: 0,
  },
};

const STATEMENTS = [
  'END', 'FOR', 'NEXT', 'DATA', 'DIM', 'READ', 'LET', 'GO', 'RUN', 'IF', 'RESTORE', 'RETURN',
  'REM', "'", 'STOP', 'ELSE', 'TRON', 'TROFF', 'DEFSTR', 'DEFINT', 'DEFSNG', 'DEFDBL', 'ON',
  'WAIT', 'ERROR', 'RESUME', 'AUTO', 'DELETE', 'LOCATE', 'CLS', 'CONSOLE', 'PSET', 'MOTOR',
  'SKIPF', 'EXEC', 'BEEP', 'COLOR', 'LINE', 'BOX', 'UNMASK', 'ATTRB', 'DEF', 'POKE', 'PRINT',
  'CONT', 'LIST', 'CLEAR', 'WHILE', 'WEND', 'NEW', 'SAVE', 'LOAD', 'MERGE', 'OPEN', 'CLOSE',
  'INPEN', 'PEN', 'PLAY', 'TAB(', 'TO', 'SUB', 'FN', 'SPC(', 'USING', 'USR', 'ERL', 'ERR',
  'OFF', 'THEN', 'NOT', 'STEP', '+', '-', '*', '/', '^', 'AND', 'OR', 'XOR', 'EQV', 'IMP',
  'MOD', '@', '>', '=', '<',
  // Disk BASIC ($D6 on)
  'DSKINI', 'DSKO$', 'KILL', 'NAME', 'FIELD', 'LSET', 'RSET', 'PUT', 'GET', 'VERIFY',
  'DEVICE', 'DIR', 'FILES', 'WRITE', 'UNLOAD', 'BACKUP', 'COPY', 'CIRCLE', 'PAINT', 'DRAW',
  'RENUM', 'SWAP', 'DENSITY',
] as const;

const FUNCTIONS = [
  'SGN', 'INT', 'ABS', 'FRE', 'SQR', 'LOG', 'EXP', 'COS', 'SIN', 'TAN', 'PEEK', 'LEN', 'STR$',
  'VAL', 'ASC', 'CHR$', 'EOF', 'CINT', 'CSNG', 'CDBL', 'FIX', 'HEX$', 'OCT$', 'STICK', 'STRIG',
  'GR$', 'LEFT$', 'RIGHT$', 'MID$', 'INSTR', 'VARPTR', 'RND', 'INKEY$', 'INPUT', 'CSRLIN',
  'POINT', 'SCREEN', 'POS', 'PTRIG',
  // Disk BASIC ($A7 on)
  'DSKF', 'CVI', 'CVS', 'CVD', 'MKI$', 'MKS$', 'MKD$', 'LOC', 'LOF', 'SPACE$', 'STRING$', 'DSKI$',
] as const;

type Words = readonly (string | null)[];
const replaced = (words: readonly string[], changes: Readonly<Record<number, string | null>>): Words => {
  const out: (string | null)[] = [...words];
  for (const [token, name] of Object.entries(changes)) out[Number(token) - 0x80] = name;
  return out;
};

const WORDS: Readonly<Record<ThomsonBasic, { readonly statements: Words; readonly functions: Words }>> = {
  mo5: {
    statements: replaced(STATEMENTS, {
      0x86: null, 0x95: null, 0x97: 'TUNE', 0xA7: null, 0xAF: 'DOS', 0xB0: null, 0xEC: 'SEARCH', 0xED: 'DENSITY',
    }),
    functions: replaced(FUNCTIONS, { 0x92: null, 0x93: null, 0x96: null, 0xAA: null, 0xAD: null }),
  },
  to770: { statements: STATEMENTS, functions: FUNCTIONS },
};

const APOSTROPHE = 0x8D;
const ELSE = 0x8F;
const FUNCTION_PREFIX = 0xFF;

const word = (mem: Uint8Array, addr: number): number => (mem[addr] << 8) | mem[addr + 1];
const hexToken = (b: number): string => `{${b.toString(16).toUpperCase().padStart(2, '0')}}`;

const ACCENT = 0x16;
/** What the letter after $16 means, as Unicode's combining marks. */
const ACCENTS: Readonly<Record<string, string>> = {
  A: '\u0300', B: '\u0301', C: '\u0302', H: '\u0308', K: '\u0327',
};

/** The accented letter at `addr`, or null where there is none before `end`. */
function accented(mem: Uint8Array, addr: number, end: number): string | null {
  if (mem[addr] !== ACCENT || addr + 2 >= end) return null;
  const mark = ACCENTS[String.fromCharCode(mem[addr + 1])];
  if (mark === undefined) return null;
  const letter = (String.fromCharCode(mem[addr + 2]) + mark).normalize('NFC');
  return letter.length === 1 ? letter : null;
}

function characters(mem: Uint8Array, start: number, end: number): string {
  let text = '';
  for (let addr = start; addr < end; addr++) {
    const letter = accented(mem, addr, end);
    text += letter ?? String.fromCharCode(mem[addr]);
    if (letter !== null) addr += 2;
  }
  return text;
}

function detokenize(mem: Uint8Array, start: number, end: number, basic: ThomsonBasic): string {
  const { statements, functions } = WORDS[basic];
  let text = '';
  // LIST does the same inside strings and remarks as outside them.
  for (let addr = start; addr < end; addr++) {
    const b = mem[addr];
    if (b < 0x80) {
      if (b === 0x3A && (mem[addr + 1] === ELSE || mem[addr + 1] === APOSTROPHE)) continue;
      const letter = accented(mem, addr, end);
      text += letter ?? String.fromCharCode(b);
      if (letter !== null) addr += 2;
      continue;
    }
    if (b === FUNCTION_PREFIX) {
      if (++addr >= end) { text += hexToken(b); break; }
      const f = mem[addr];
      text += (f >= 0x80 ? functions[f - 0x80] : null) ?? hexToken(b) + hexToken(f);
      continue;
    }
    text += statements[b - 0x80] ?? hexToken(b);
  }
  return text;
}

/** Detokenise the program in `mem`, the 64K the CPU sees. */
export function parseThomsonBasic(mem: Uint8Array, basic: ThomsonBasic): BasicListingLine[] {
  const layout = LAYOUTS[basic];
  if (mem.length < 0x10000) return [];
  const start = word(mem, layout.program);
  const end = word(mem, layout.variables);
  if (start < layout.from || start > end || end > layout.to) return [];

  const lines: BasicListingLine[] = [];
  let addr = start;
  while (addr + 4 <= end) {
    const next = word(mem, addr);
    if (next === 0) break;
    // A link must move forward and land just after its own line's 00.
    if (next <= addr + 4 || next > end || mem[next - 1] !== 0) break;
    lines.push({ lineNumber: word(mem, addr + 2), text: detokenize(mem, addr + 4, next - 1, basic) });
    addr = next;
  }
  return lines;
}

// ── Numbers ────────────────────────────────────────────────────────────────

/** A single (4 bytes) or a double (8) as PRINT shows it, without the space it
 *  puts in front: 6 or 16 digits, no zero before the point, and an exponent
 *  where the number does not fit in that many places either side of the point
 *  (.0001 → .0001, 1/30 → 3.33333E-02, 1000000 → 1E+06, 1D16 → 1D+16). */
export function formatThomsonNumber(mem: Uint8Array, addr: number, size: 4 | 8): string {
  const exponent = mem[addr];
  if (exponent === 0) return '0';
  const high = mem[addr + 1];
  let mantissa = BigInt(high | 0x80);
  for (let i = 2; i < size; i++) mantissa = mantissa << 8n | BigInt(mem[addr + i]);
  const sign = (high & 0x80) !== 0 ? '-' : '';
  const digits = size === 4 ? 6 : 16;

  const { figures, power } = decimal(mantissa, exponent - 128 - (size - 1) * 8, digits);
  const places = Math.max(0, figures.length - 1 - power);
  if (power >= digits || places > digits) {
    const rest = figures.length > 1 ? `.${figures.slice(1)}` : '';
    const mark = size === 4 ? 'E' : 'D';
    return `${sign}${figures[0]}${rest}${mark}${power < 0 ? '-' : '+'}${String(Math.abs(power)).padStart(2, '0')}`;
  }
  const whole = power < 0 ? '' : figures.slice(0, power + 1).padEnd(power + 1, '0');
  const fraction = power < 0 ? '0'.repeat(-power - 1) + figures : figures.slice(power + 1);
  return sign + whole + (fraction ? `.${fraction}` : '');
}

/** `mantissa` × 2^`shift` to so many significant figures, without the zeros at
 *  the end, and the power of ten of the first. A double has 56 bits, more than
 *  a JavaScript number holds, so this is in whole numbers. */
function decimal(mantissa: bigint, shift: number, digits: number): { figures: string; power: number } {
  const top = shift >= 0 ? mantissa << BigInt(shift) : mantissa;
  const bottom = shift >= 0 ? 1n : 1n << BigInt(-shift);
  // Estimated from the bits, then put right if it is one out.
  let power = Math.floor((mantissa.toString(2).length - 1 + shift) * Math.LOG10E * Math.LN2);
  for (;;) {
    const scale = digits - 1 - power;
    const n = scale >= 0 ? top * 10n ** BigInt(scale) : top;
    const d = scale >= 0 ? bottom : bottom * 10n ** BigInt(-scale);
    const figures = ((n * 2n + d) / (d * 2n)).toString();
    if (figures.length === digits) return { figures: figures.replace(/0+$/, ''), power };
    power += figures.length > digits ? 1 : -1;
  }
}

// ── Variables ──────────────────────────────────────────────────────────────

const INTEGER = 2, STRING = 3, SINGLE = 4, DOUBLE = 8;
/** What follows the name; a single has nothing. */
const SUFFIX: Readonly<Record<number, string>> = { [INTEGER]: '%', [STRING]: '$', [SINGLE]: '', [DOUBLE]: '#' };

function value(mem: Uint8Array, addr: number, type: number): string {
  if (type === INTEGER) return String(word(mem, addr) << 16 >> 16);
  if (type !== STRING) return formatThomsonNumber(mem, addr, type === DOUBLE ? 8 : 4);
  const at = word(mem, addr + 1);
  return characters(mem, at, Math.min(mem.length, at + mem[addr]));
}

/** The variables and arrays in `mem`, the 64K the CPU sees. */
export function parseThomsonVariables(mem: Uint8Array, basic: ThomsonBasic): BasicVariable[] {
  const layout = LAYOUTS[basic];
  if (mem.length < 0x10000) return [];
  const start = word(mem, layout.variables);
  const end = word(mem, layout.end);
  const arrays = layout.arrays === null ? end : word(mem, layout.arrays);
  if (start < layout.from || start > arrays || arrays > end || end > layout.to) return [];

  const vars: BasicVariable[] = [];
  let addr = start;
  while (addr < end) {
    const head = mem[addr];
    const isArray = layout.arrays === null ? (head & 0x80) !== 0 : addr >= arrays;
    // The MO5 has no doubles: there bit 7 is the array's.
    const type = layout.arrays === null ? (head >> 4) & 7 : head >> 4;
    const suffix = SUFFIX[type];
    const nameEnd = addr + 1 + (head & 15) + layout.nameExtra;
    if (suffix === undefined || nameEnd === addr + 1 || nameEnd > end) break;
    const isFunction = (mem[addr + 1] & 0x80) !== 0;
    const name = String.fromCharCode(...mem.subarray(addr + 1, nameEnd).map((c) => c & 0x7F)) + suffix;

    if (!isArray) {
      if (nameEnd + type > end) break;
      if (!isFunction) vars.push({ name, kind: type === STRING ? 'string' : 'number', value: value(mem, nameEnd, type) });
      addr = nameEnd + type;
      continue;
    }
    const next = nameEnd + word(mem, nameEnd) + layout.arrayExtra;
    const dimensions = mem[nameEnd + 2];
    if (dimensions === 0 || nameEnd + 3 + dimensions * 2 > next || next > end) break;
    const bounds: number[] = [];
    for (let i = 0; i < dimensions; i++) bounds.unshift(word(mem, nameEnd + 3 + i * 2) - 1);
    vars.push({ name: `${name}(${bounds.join(',')})`, kind: 'array' });
    addr = next;
  }
  return vars;
}
