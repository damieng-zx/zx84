/**
 * The Thomson BASIC parser on memory made here by hand. The token numbers are
 * the ROMs' own; the numbers' bytes are worked out from Microsoft's format
 * (exponent excess 128, then the mantissa with the sign over its top bit), and
 * their text is what PRINT shows on the TO7/70.
 */
import { describe, expect, it } from 'vitest';
import { formatThomsonNumber, parseThomsonBasic, parseThomsonVariables, type ThomsonBasic } from '@/basic/thomson-basic-parser.ts';

const POINTERS = {
  mo5: { program: 0x2113, variables: 0x2115, end: 0x2117, at: 0x2800 },
  to770: { program: 0x611C, variables: 0x611E, end: 0x6122, at: 0x6800 },
} as const;

type Part = number | string;
const bytes = (...parts: Part[]): number[] => parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : [p]));

/** Memory with these lines, each a number and its body, then the variables. */
function memory(basic: ThomsonBasic, lines: readonly [number, number[]][], variables: number[] = [], arrays: number[] = []) {
  const p = POINTERS[basic];
  const mem = new Uint8Array(0x10000);
  const word = (at: number, v: number) => { mem[at] = v >> 8; mem[at + 1] = v & 0xFF; };
  let at: number = p.at;
  word(p.program, at);
  for (const [number, body] of lines) {
    const next = at + 4 + body.length + 1;
    word(at, next);
    word(at + 2, number);
    mem.set(body, at + 4);
    at = next;
  }
  at += 2;
  word(p.variables, at);
  mem.set(variables, at);
  at += variables.length;
  if (basic === 'to770') word(0x6120, at);
  mem.set(arrays, at);
  word(p.end, at + arrays.length);
  return mem;
}
const list = (basic: ThomsonBasic, ...parts: Part[]) => parseThomsonBasic(memory(basic, [[10, bytes(...parts)]]), basic)[0].text;

describe('Thomson BASIC listings', () => {
  it('follows the links and keeps the line numbers, to the largest', () => {
    const mem = memory('mo5', [[0, bytes(0x9D)], [63999, bytes(0x80)]]);
    expect(parseThomsonBasic(mem, 'mo5')).toEqual([
      { lineNumber: 0, text: 'CLS' }, { lineNumber: 63999, text: 'END' },
    ]);
  });

  it('writes GO and TO or SUB together', () => {
    expect(list('mo5', 0x87, 0xBB, ' 40:', 0x87, 0xBC, ' 50')).toBe('GOTO 40:GOSUB 50');
  });

  it('leaves out the colon the machine puts before ELSE and an apostrophe', () => {
    expect(list('to770', 'A:', 0x8F, 'B:', 0x8D, ' C: D')).toBe("AELSEB' C: D");
  });

  it('treats strings and remarks as anything else, as LIST does', () => {
    // POKEd into both machines: they print FORELSE'EOF for these.
    const odd = [0x81, ':', 0x8F, 0x8D, 0xFF, 0x90] as const;
    expect(list('mo5', 0xAB, '"', ...odd, '"')).toBe("PRINT\"FORELSE'EOF\"");
    expect(list('to770', 0x8C, ...odd)).toBe("REMFORELSE'EOF");
  });

  it('reads accented letters, in strings and remarks', () => {
    expect(list('mo5', '"', 0x16, 'Be', 0x16, 'Kc', 0x16, 'Ci"')).toBe('"éçî"');
  });

  it("uses each machine's own words", () => {
    // 97 is TUNE on the MO5 and WAIT on the TO7/70, which alone has CDBL.
    expect([list('mo5', 0x97), list('to770', 0x97)]).toEqual(['TUNE', 'WAIT']);
    expect([list('mo5', 0xFF, 0x93), list('to770', 0xFF, 0x93)]).toEqual(['{FF}{93}', 'CDBL']);
    expect([list('mo5', 0xFF, 0xA7), list('mo5', 0xD6)]).toEqual(['DSKF', 'DSKINI']);
  });

  it('stops at a link that goes backwards or into the middle of a line', () => {
    for (const link of [0x2800, 0x2806]) {
      const mem = memory('mo5', [[10, bytes('ABCDEF')], [20, bytes('G')]]);
      mem.set([link >> 8, link & 0xFF], 0x2800);
      expect(parseThomsonBasic(mem, 'mo5')).toEqual([]);
    }
  });

  it('has nothing to list before BASIC has started', () => {
    const mem = new Uint8Array(0x10000);
    for (const basic of ['mo5', 'to770'] as const) {
      expect([parseThomsonBasic(mem, basic), parseThomsonVariables(mem, basic)]).toEqual([[], []]);
    }
  });
});

describe('Thomson BASIC numbers', () => {
  it.each<[string, ...number[]]>([
    ['0', 0x00, 0x7F, 0xFF, 0xFF],
    ['1', 0x81, 0x00, 0x00, 0x00],
    ['-5', 0x83, 0xA0, 0x00, 0x00],
    ['.1', 0x7D, 0x4C, 0xCC, 0xCD],
    ['.333333', 0x7F, 0x2A, 0xAA, 0xAB],
    ['.0001', 0x73, 0x51, 0xB7, 0x17],
    ['1E-07', 0x69, 0x56, 0xBF, 0x95],
    ['1E+06', 0x94, 0x74, 0x24, 0x00],
    // 999999.5 rounds up to a seventh digit.
    ['1E+06', 0x94, 0x74, 0x23, 0xF8],
    ['1000000000000000', 0xB2, 0x63, 0x5F, 0xA9, 0x31, 0xA0, 0x00, 0x00],
    ['1D+16', 0xB6, 0x0E, 0x1B, 0xC9, 0xBF, 0x04, 0x00, 0x00],
    ['.3333333333333333', 0x7F, 0x2A, 0xAA, 0xAA, 0xAA, 0xAA, 0xAA, 0xAB],
  ])('shows %s', (text, ...value) => {
    expect(formatThomsonNumber(Uint8Array.from(value), 0, value.length as 4 | 8)).toBe(text);
  });
});

describe('Thomson BASIC variables', () => {
  it('reads each type on the MO5, with an array among them', () => {
    const vars = [
      0x22, ...bytes('AB'), 0xFF, 0xFE,                 // AB% = -2
      // K(2,3): two dimensions, the last first, and 3 x 4 singles.
      0xC1, ...bytes('K'), 0x00, 53, 2, 0, 4, 0, 3, ...new Array<number>(48).fill(0),
      0x31, ...bytes('S'), 2, 0x90, 0x00,               // S$, two characters at 9000
      0x41, ...bytes('X'), 0x81, 0x00, 0x00, 0x00,      // X = 1
    ];
    const mem = memory('mo5', [], vars);
    mem.set(bytes('OK!'), 0x9000);
    expect(parseThomsonVariables(mem, 'mo5')).toEqual([
      { name: 'AB%', kind: 'number', value: '-2' },
      { name: 'K(2,3)', kind: 'array' },
      { name: 'S$', kind: 'string', value: 'OK' },
      { name: 'X', kind: 'number', value: '1' },
    ]);
  });

  it("reads the TO7/70's doubles and its arrays, whose length counts itself", () => {
    const vars = [0x80, ...bytes('D'), 0x81, 0, 0, 0, 0, 0, 0, 0];
    const arrays = [0x21, ...bytes('MM'), 0x00, 9, 1, 0, 2, 0, 0, 0, 0, 0x20, ...bytes('N'), 0x00, 7, 1, 0, 1, 0, 0];
    expect(parseThomsonVariables(memory('to770', [], vars, arrays), 'to770')).toEqual([
      { name: 'D#', kind: 'number', value: '1' },
      { name: 'MM%(1)', kind: 'array' },
      { name: 'N%(0)', kind: 'array' },
    ]);
  });

  it('passes over a function that DEF FN made', () => {
    const vars = [0x41, 0xC1, 0x28, 0x10, 0, 0, 0x41, ...bytes('B'), 0x82, 0, 0, 0];
    expect(parseThomsonVariables(memory('mo5', [], vars), 'mo5')).toEqual([{ name: 'B', kind: 'number', value: '2' }]);
  });
});
