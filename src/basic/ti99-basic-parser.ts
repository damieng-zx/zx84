/**
 * TI Extended BASIC listing and variable parser, which reads TI BASIC's programs
 * too: they are stored in the same way, with fewer tokens.
 *
 * The tokens and the program format are described on Ninerpedia
 * (https://www.ninerpedia.org/wiki/BASIC_tokens and BASIC_file_formats). The rest
 * was read off a running Extended BASIC, with and without the 32K, and checked
 * against LIST and PRINT:
 *
 *   - >8330 and >8332 point to the first and last byte of the line number table:
 *     four bytes a line, the highest number first, the number and the address of
 *     the line's first token. The byte before that is the length, with the 00
 *     that ends the line.
 *   - The table and the lines are in video memory, or in the 32K when it is
 *     fitted. The table's address says which, also when there is no program.
 *   - >833E points to the newest variable, always in video memory: a flag byte
 *     (>80 a string, >40 a function, the low three bits the number of
 *     dimensions), the length of the name, the address of the next variable, the
 *     address of the name, the highest subscript of each dimension, and the value.
 *   - A string's value is the address of its text, whose length is the byte
 *     before it, or 0 for an empty string. A number's is its eight bytes, or their
 *     address in the 32K when that is fitted.
 *   - A SUB's parameter that is the caller's own variable has >20 set too. Its last
 *     field is then the address of the caller's: of its value, or of its highest
 *     subscripts for an array.
 *   - A number is an exponent of 100, 64 more than it is, and seven bytes of two
 *     decimal digits. A negative one has its first two bytes negated.
 */

import type { BasicListingLine, BasicVariable } from './types.ts';

/** Reads a byte at a CPU address, or at an address in video memory. */
type Peek = (addr: number) => number;

export interface Ti99BasicMemory {
  /** The scratch-pad RAM, >8300 to >83FF. */
  readonly pad: Uint8Array;
  readonly vram: Uint8Array;
  /** The byte at a CPU address, without side effects. */
  readonly cpu: Peek;
}

const LINE_TABLE = 0x30;
const LINE_TABLE_END = 0x32;
const SYMBOLS = 0x3E;

const TOKENS: Readonly<Record<number, string>> = Object.fromEntries([
  [0x81, `ELSE :: ! IF GO GOTO GOSUB RETURN DEF DIM END FOR LET BREAK UNBREAK TRACE UNTRACE INPUT DATA RESTORE
    RANDOMIZE NEXT READ STOP DELETE REM ON PRINT CALL OPTION OPEN CLOSE SUB DISPLAY IMAGE ACCEPT ERROR WARNING
    SUBEXIT SUBEND RUN LINPUT`],
  [0xB0, 'THEN TO STEP , ; : ) ( &'],
  [0xBA, 'OR AND XOR NOT = < > + - * / ^'],
  [0xCA, `EOF ABS ATN COS EXP INT LOG SGN SIN SQR TAN LEN CHR$ RND SEG$ POS VAL STR$ ASC PI REC MAX MIN RPT$`],
  [0xE8, 'NUMERIC DIGIT UALPHA SIZE ALL USING BEEP ERASE AT BASE'],
  [0xF3, 'VARIABLE RELATIVE INTERNAL SEQUENTIAL OUTPUT UPDATE APPEND FIXED PERMANENT TAB # VALIDATE'],
].flatMap(([first, words]) => (words as string).split(/\s+/).map((word, i) => [(first as number) + i, word])));

const STATEMENT_END = 0x82;
const REMARK = 0x83;
const REM = 0x9A;
const COLON = 0xB5;
const QUOTED = 0xC7;
const UNQUOTED = 0xC8;
const LINE_NUMBER = 0xC9;
/** Statement words, and THEN, TO and STEP, always have a space after them. */
const isStatement = (b: number): boolean => b >= 0x81 && b <= 0xB2;

const word = (peek: Peek, addr: number): number => (peek(addr) << 8) | peek(addr + 1);

/** Where BASIC keeps the program, or null when these are not BASIC's pointers. */
function lineTable(m: Ti99BasicMemory): { first: number; last: number; expansion: boolean; peek: Peek } | null {
  const pad: Peek = (a) => m.pad[a];
  const first = word(pad, LINE_TABLE);
  const last = word(pad, LINE_TABLE_END);
  const expansion = first >= 0xA000;
  if (last < first || (!expansion && (first < 0x400 || last > 0x3FFF))) return null;
  return { first, last, expansion, peek: expansion ? m.cpu : (a) => m.vram[a & 0x3FFF] };
}

/** One line as LIST prints it. Two words, names, numbers or strings side by side
 *  get a space between them. */
function detokenize(bytes: readonly number[]): string {
  let text = '';
  let afterWord = false;
  let afterString = false;
  const put = (part: string, isWord: boolean, isString = false): void => {
    if (isWord && afterWord && !(isString && afterString) && !text.endsWith(' ')) text += ' ';
    text += part;
    afterWord = isWord;
    afterString = isString;
  };
  const counted = (at: number): string => String.fromCharCode(...bytes.slice(at + 2, at + 2 + bytes[at + 1]));

  for (let i = 0; i < bytes.length;) {
    const b = bytes[i];
    if (b < 0x80) {
      let end = i;
      while (end < bytes.length && bytes[end] < 0x80) end++;
      put(String.fromCharCode(...bytes.slice(i, end)), true);
      i = end;
    } else if (b === REM || b === REMARK) {
      put(TOKENS[b] + String.fromCharCode(...bytes.slice(i + 1)), true);
      break;
    } else if (b === QUOTED) {
      put(`"${counted(i).replace(/"/g, '""')}"`, true, true);
      i += 2 + bytes[i + 1];
    } else if (b === UNQUOTED) {
      put(counted(i), true);
      i += 2 + bytes[i + 1];
    } else if (b === LINE_NUMBER) {
      put(String(((bytes[i + 1] << 8) | bytes[i + 2]) || 0), true);
      i += 3;
    } else {
      const name = TOKENS[b] ?? `{${b.toString(16).toUpperCase()}}`;
      // Colons with nothing between them would read as another "::".
      if ((b === COLON || b === STATEMENT_END) && text.endsWith(':')) text += ' ';
      put(name, /^(?:[A-Z]|::)/.test(name));
      if (isStatement(b)) text += ' ';
      i++;
    }
  }
  return text.trimEnd();
}

export function parseTi99Basic(m: Ti99BasicMemory): BasicListingLine[] {
  const table = lineTable(m);
  if (!table) return [];
  const { first, last, peek } = table;
  if ((last - first + 1) % 4 !== 0) return [];
  const lines: BasicListingLine[] = [];
  for (let at = last - 3; at >= first; at -= 4) {
    const lineNumber = word(peek, at);
    const start = word(peek, at + 2);
    const length = peek(start - 1);
    // Other programs use the scratch pad for their own ends.
    if (lineNumber === 0 || lineNumber > 32767 || lineNumber <= (lines.at(-1)?.lineNumber ?? 0)) return [];
    if (length === 0 || peek(start + length - 1) !== 0) return [];
    lines.push({ lineNumber, text: detokenize(Array.from({ length: length - 1 }, (_, i) => peek(start + i))) });
  }
  return lines;
}

// ── Numbers ────────────────────────────────────────────────────────────────

/** Round significant digits to `keep` of them, dropping the zeros at the end. */
function roundTo(digits: string, exponent: number, keep: number): { digits: string; exponent: number } {
  const kept = digits.slice(0, keep).padStart(1, '0').split('').map(Number);
  let carry = Number(digits[keep] ?? 0) >= 5 ? 1 : 0;
  for (let i = kept.length - 1; i >= 0 && carry; i--) {
    kept[i] = (kept[i] + 1) % 10;
    carry = kept[i] === 0 ? 1 : 0;
  }
  if (carry) kept.unshift(1);
  return { digits: kept.join('').replace(/0+$/, ''), exponent: exponent + carry };
}

/** An eight-byte number as PRINT shows it, without the space round it: ten digits
 *  if that is enough, or six and an exponent (.0033333333, 1234567890, 100000.,
 *  1.23457E+10, 3.33333E-06, 1.E+**). */
export function formatTi99Number(bytes: ArrayLike<number>): string {
  let head = (bytes[0] << 8) | bytes[1];
  if (head === 0) return '0';
  const sign = head & 0x8000 ? '-' : '';
  if (sign) head = -head & 0xFFFF;
  const pairs = [head & 0xFF, ...Array.from({ length: 6 }, (_, i) => bytes[i + 2])];
  const all = pairs.map((pair) => String(pair).padStart(2, '0')).join('');
  const significant = all.replace(/^0+/, '');
  const digits = significant.replace(/0+$/, '');
  if (!digits) return '0';
  /** The power of ten of the first digit. */
  const exponent = 2 * ((head >> 8) - 64) + 1 - (all.length - significant.length);

  if (exponent < 10) {
    if (exponent >= 0 && digits.length <= exponent + 1) return sign + digits.padEnd(exponent + 1, '0');
    // Ten digits, or ten places after the point for a number below 1.
    const keep = exponent < 0 ? 11 + exponent : 10;
    if (exponent >= -5 || digits.length <= keep) {
      const r = roundTo(digits, exponent, keep);
      if (r.exponent < 0) return `${sign}.${'0'.repeat(-r.exponent - 1)}${r.digits}`;
      if (r.exponent < 10) {
        const whole = r.digits.slice(0, r.exponent + 1).padEnd(r.exponent + 1, '0');
        return `${sign}${whole}.${r.digits.slice(r.exponent + 1)}`;
      }
    }
  }
  const r = roundTo(digits, exponent, 6);
  const power = Math.abs(r.exponent) > 99 ? '**' : String(Math.abs(r.exponent)).padStart(2, '0');
  return `${sign}${r.digits[0]}.${r.digits.slice(1)}E${r.exponent < 0 ? '-' : '+'}${power}`;
}

// ── Variables ──────────────────────────────────────────────────────────────

const STRING = 0x80;
const FUNCTION = 0x40;
const BY_REFERENCE = 0x20;
const NAME = /^[A-Z@[\]\\_][A-Z0-9@_]*\$?$/;

/** The variables, the oldest first. While a SUB is running they are its own. */
export function parseTi99BasicVariables(m: Ti99BasicMemory): BasicVariable[] {
  const table = lineTable(m);
  if (!table) return [];
  const vram: Peek = (a) => m.vram[a & 0x3FFF];
  const valuesAt = table.expansion ? m.cpu : vram;
  const vars: BasicVariable[] = [];
  let next = word((a) => m.pad[a], SYMBOLS);
  while (next !== 0) {
    const at = next;
    if (at < 0x400 || at > 0x3FF8) return [];
    const flags = vram(at);
    const length = vram(at + 1);
    const nameAt = word(vram, at + 4);
    // A name is in video memory, or where the program is.
    const namePeek = nameAt < 0x4000 ? vram : m.cpu;
    const name = length <= 15 ? String.fromCharCode(...Array.from({ length }, (_, i) => namePeek(nameAt + i))) : '';
    // Each is lower than the last; other programs' data does not get this far.
    next = word(vram, at + 2);
    if (!NAME.test(name) || name.endsWith('$') !== ((flags & STRING) !== 0) || (next !== 0 && next <= at)) return [];
    if (flags & FUNCTION) continue;

    const dimensions = flags & 7;
    const field = at + 6;
    if (dimensions > 0) {
      const bounds = flags & BY_REFERENCE ? word(vram, field) : field;
      const highest = Array.from({ length: dimensions }, (_, i) => word(vram, bounds + i * 2));
      vars.push({ name: `${name}(${highest.join(',')})`, kind: 'array' });
    } else if (flags & STRING) {
      const text = word(vram, flags & BY_REFERENCE ? word(vram, field) : field);
      const size = text === 0 ? 0 : vram(text - 1);
      vars.push({ name, kind: 'string', value: String.fromCharCode(...Array.from({ length: size }, (_, i) => vram(text + i))) });
    } else {
      let value = field;
      if (table.expansion) value = word(vram, value);
      if (flags & BY_REFERENCE) value = word(valuesAt, value);
      vars.push({ name, kind: 'number', value: formatTi99Number(Array.from({ length: 8 }, (_, i) => valuesAt(value + i))) });
    }
  }
  return vars.reverse();
}
