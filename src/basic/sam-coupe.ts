import type { BasicListingLine, BasicVariable } from './types.ts';

// sam-coupe-spec/firmware.md. Keyword spellings observed by LISTing test
// lines in the guest. Empty slots are unassigned, not literal minus signs.
const commands = [
  'USING', 'WRITE', 'AT', 'TAB', 'OFF', 'WHILE', 'UNTIL', 'LINE', 'THEN', 'TO', 'STEP',
  'DIR', 'FORMAT', 'ERASE', 'MOVE', 'SAVE', 'LOAD', 'MERGE', 'VERIFY',
  'OPEN', 'CLOSE', 'CIRCLE', 'PLOT', 'LET', 'BLITZ', 'BORDER', 'CLS',
  'PALETTE', 'PEN', 'PAPER', 'FLASH', 'BRIGHT', 'INVERSE', 'OVER', 'FATPIX',
  'CSIZE', 'BLOCKS', 'MODE', 'GRAB', 'PUT', 'BEEP', 'SOUND', 'NEW',
  'RUN', 'STOP', 'CONTINUE', 'CLEAR', 'GO TO', 'GO SUB', 'RETURN', 'REM',
  'READ', 'DATA', 'RESTORE', 'PRINT', 'LPRINT', 'LIST', 'LLIST', 'DUMP',
  'FOR', 'NEXT', 'PAUSE', 'DRAW', 'DEFAULT', 'DIM', 'INPUT', 'RANDOMIZE',
  'DEF FN', 'DEF KEYCODE', 'DEF PROC', 'END PROC', 'RENUM', 'DELETE', 'REF', 'COPY',
  '', 'KEYIN', 'LOCAL', 'LOOP IF', 'DO', 'LOOP', 'EXIT IF', 'IF',
  'IF', 'ELSE', 'ELSE', 'END IF', 'KEY', 'ON ERROR', 'ON', 'GET',
  'OUT', 'POKE', 'DPOKE', 'RENAME', 'CALL', 'ROLL', 'SCROLL', 'SCREEN',
  'DISPLAY', 'BOOT', 'LABEL', 'FILL', 'WINDOW', 'AUTO', 'POP', 'RECORD',
  'DEVICE', 'PROTECT', 'HIDE', 'ZAP', 'POW', 'BOOM', 'ZOOM',
];
const functions = [
  'PI', 'RND', 'POINT', 'FREE', 'LENGTH', 'ITEM', 'ATTR', 'FN',
  'BIN', 'XMOUSE', 'YMOUSE', 'XPEN', 'YPEN', 'RAMTOP', '', 'INSTR',
  'INKEY$', 'SCREEN$', 'MEM$', '', 'PATH$', 'STRING$', '', '',
  'SIN', 'COS', 'TAN', 'ASN', 'ACS', 'ATN', 'LN', 'EXP',
  'ABS', 'SGN', 'SQR', 'INT', 'USR', 'IN', 'PEEK', 'DPEEK',
  'DVAR', 'SVAR', 'BUTTON', 'EOF', 'PTR', '', 'UDG', '',
  'LEN', 'CODE', 'VAL$', 'VAL', 'TRUNC$', 'CHR$', 'STR$', 'BIN$',
  'HEX$', 'USR$', '', 'NOT', '', '', '', 'MOD',
  'DIV', 'BOR', '', 'BAND', 'OR', 'AND', '<>', '<=', '>=',
];

type Pages = readonly Uint8Array[];
const byte = (pages: Pages, p: number) => pages[p >> 14][p & 0x3fff];
const word = (pages: Pages, p: number) => byte(pages, p) + 256 * byte(pages, p + 1);
const escapeByte = (v: number) => '{' + v.toString(16).toUpperCase().padStart(2, '0') + '}';
const char = (v: number) => v >= 32 && v < 127 ? String.fromCharCode(v) : escapeByte(v);

function pointer(pages: Pages, address: number): number {
  const pos = address - 0x4000; // MGT system page is physical RAM page zero
  const page = byte(pages, pos);
  const offset = word(pages, pos + 1) - 0x8000;
  return page < pages.length && offset >= 0 && offset < 0x4000 ? page * 16384 + offset : -1;
}

function decodeLine(pages: Pages, p: number, end: number): string | null {
  let quoted = false, comment = false, text = '';
  while (p < end) {
    const c = byte(pages, p++);
    if (c === 34 && !comment) quoted = !quoted;
    if (c >= 16 && c <= 23 && !comment) {
      // Preserve formatting escapes and their byte arguments as literals.
      const args = c < 22 ? 1 : 2;
      if (p + args > end) return null;
      text += escapeByte(c);
      for (let i = 0; i < args; i++) text += escapeByte(byte(pages, p++));
    } else if (comment || quoted || c === 34) {
      text += char(c);
    } else if (c === 14) {
      if (p + 5 > end) return null;
      p += 5;
    } else if (c >= 0x85) {
      if (c === 255 && p === end) return null;
      const code = c === 255 ? byte(pages, p++) : c;
      const token = c === 255 ? functions[code - 0x3b] : commands[c - 0x85];
      if (!token) {
        text += (c === 255 ? escapeByte(255) : '') + escapeByte(code);
      } else if (c === 255 && code >= 0x81) {
        text += token;
      } else {
        if (text && /[\w$"):]/.test(text.at(-1)!)) text += ' ';
        text += token;
        const next = p < end ? byte(pages, p) : 0;
        if (next && ![32, 41, 44, 58, 59].includes(next) &&
            (c !== 255 || ![43, 45, 42, 47, 61].includes(next))) text += ' ';
      }
      comment = c === 0xb7;
    } else text += char(c);
  }
  return text;
}

export function samListing(pages: Pages): BasicListingLine[] {
  const result: BasicListingLine[] = [];
  let p = pointer(pages, 0x5a9f);
  const limit = pointer(pages, 0x5a87);
  if (p < 0) return result;
  while (p + 4 <= limit && byte(pages, p) !== 255) {
    const lineNumber = byte(pages, p) * 256 + byte(pages, p + 1);
    const len = word(pages, p + 2);
    p += 4;
    if (!len || p + len > limit || byte(pages, p + len - 1) !== 13) break;
    const text = decodeLine(pages, p, p + len - 1);
    if (text === null) break;
    result.push({ lineNumber, text });
    p += len;
  }
  return result;
}

function numberAt(pages: Pages, p: number): string {
  const exponent = byte(pages, p);
  const sign = byte(pages, p + 1);
  if (!exponent) return String(word(pages, p + 2) - (sign ? 65536 : 0));
  const fraction = (128 | sign) * 0x1000000 + byte(pages, p + 2) * 65536
    + byte(pages, p + 3) * 256 + byte(pages, p + 4);
  const value = (sign & 128 ? -1 : 1) * fraction * 2 ** (exponent - 160);
  return String(Number(value.toPrecision(9)));
}

function readText(pages: Pages, start: number, len: number): string {
  let s = '';
  for (let i = 0; i < len; i++) s += char(byte(pages, start + i));
  return s;
}

function numbers(pages: Pages, out: BasicVariable[], start: number, end: number) {
  if (start < 0 || start + 52 > end) return;
  const visited = new Set<number>();
  for (let i = 0; i < 26; i++) {
    let link = start + 2 * i;
    for (;;) {
      const offset = word(pages, link);
      if (offset === 0xffff) break;
      // Both table entries and record links count from the HIGH offset byte.
      const pos = link + 1 + offset;
      if (pos < start + 52 || pos + 8 > end || visited.has(pos)) break;
      visited.add(pos);
      const flags = byte(pages, pos);
      const len = flags & 31;
      const value = pos + 3 + len;
      const loop = !!(flags & 64);
      if (value + (loop ? 19 : 5) > end) break;
      link = pos + 1;
      if (flags & 0xa0) continue; // unused or hidden
      const name = String.fromCharCode(97 + i) + readText(pages, pos + 3, len);
      out.push({
        name, kind: loop ? 'for-next' : 'number', value: numberAt(pages, value),
        detail: loop ? 'TO ' + numberAt(pages, value + 5) + ' STEP ' + numberAt(pages, value + 10) : undefined,
      });
    }
  }
}

function array(pages: Pages, name: string, p: number, end: number, numeric: boolean): BasicVariable | null {
  if (p >= end) return null;
  const count = byte(pages, p++);
  if (!count || p + count * 2 > end) return null;
  const dims: number[] = [];
  let size = numeric ? 5 : 1;
  for (let i = 0; i < count; i++, p += 2) {
    const n = word(pages, p);
    if (!n || size * n > end - p) return null;
    size *= n;
    dims.push(n);
  }
  if (size !== end - p) return null;
  const stride = numeric ? 5 : dims[count - 1];
  const items: string[] = [];
  for (; p < end && items.length < 16; p += stride) {
    items.push(numeric ? numberAt(pages, p) : '"' + readText(pages, p, Math.min(80, stride))
      + (stride > 80 ? '…' : '') + '"');
  }
  if (p < end) items.push('…');
  return { name: name + '(' + dims.join(',') + ')', kind: 'array', detail: '[' + items.join(', ') + ']' };
}

export function samVariables(pages: Pages): BasicVariable[] {
  const result: BasicVariable[] = [];
  numbers(pages, result, pointer(pages, 0x5a87), pointer(pages, 0x5a84));
  let p = pointer(pages, 0x5a81);
  const end = pointer(pages, 0x5a93);
  if (p < 0) return result;
  while (p + 14 <= end && byte(pages, p) !== 255) {
    const flags = byte(pages, p);
    const len = flags & 31;
    const remainder = word(pages, p + 12);
    if (len > 10 || remainder >= 16384) break;
    const size = byte(pages, p + 11) * 16384 + remainder;
    const start = p + 14;
    if (start + size > end) break;
    if (!(flags & 128)) {
      const name = readText(pages, p + 1, len) + (flags & 32 ? '' : '$');
      if (flags & 96) {
        const v = array(pages, name, start, start + size, !!(flags & 32));
        if (!v) break;
        result.push(v);
      } else result.push({ name, kind: 'string', value: readText(pages, start, size) });
    }
    p = start + size;
  }
  return result;
}
