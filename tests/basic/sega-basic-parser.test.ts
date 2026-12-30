/**
 * Sega BASIC listing. The program bytes were read out of BASIC Level III after
 * typing each line at its prompt, and the expected text is what its own LIST then
 * showed. The keyword tables here are cut down to the names the lines use.
 */

import { describe, expect, it } from 'vitest';
import { parseSegaBasic } from '@/basic/sega-basic-parser.ts';

const PROGRAM = 0x9800;

const table = (entries: readonly [string, number][]): number[] =>
  [...entries.flatMap(([name, token]) => [...name].map(c => c.charCodeAt(0)).concat(token)), 0];
const STATEMENTS = table([['LIST', 0x82], ['REM', 0x90], ['PRINT', 0x91], ['?', 0x91], ['DATA', 0x93],
  ['GOTO', 0x9D], ['IF', 0xA4], ['+', 0xC4], ['=', 0xCB], ['THEN', 0xE3]]);
const FUNCTIONS = table([['ABS', 0x80], ['LEFT$', 0xA3]]);

const HI = [0x10, 0x0A, 0, 0, 0, 0x91, 0x20, 0x22, 0x48, 0x49, 0x22, 0x3B, 0x41, 0xC4, 0x31, 0x2E, 0x35, 0x3A, 0x90, 0x20, 0x58, 0x0D];
const IF = [0x15, 0x14, 0, 0, 0, 0xA4, 0x20, 0x41, 0xCB, 0x31, 0x20, 0xE3, 0x20, 0x31, 0x30, 0x20, 0x45, 0x4C, 0x53, 0x45, 0x20, 0x9D, 0x20, 0x32, 0x30, 0x30, 0x0D];
const LEFT = [0x0B, 0xC8, 0, 0, 0, 0x41, 0x24, 0xCB, 0x80, 0xA3, 0x28, 0x42, 0x24, 0x2C, 0x32, 0x29, 0x0D];
const DATA = [0x05, 0xE8, 0x03, 0, 0, 0x93, 0x20, 0x31, 0x2C, 0x32, 0x0D];

function memory(lines: number[][], keywords = 0x17C0, pointer = 0x8160): Uint8Array {
  const mem = new Uint8Array(0x10000);
  mem.set(STATEMENTS, keywords);
  mem.set(FUNCTIONS, keywords + 0x1A0);
  mem.set([PROGRAM & 0xFF, PROGRAM >> 8], pointer);
  mem.set(lines.flat(), PROGRAM);
  return mem;
}

describe('Sega BASIC listing', () => {
  it('reads statements, functions, operators and high line numbers', () => {
    expect(parseSegaBasic(memory([HI, IF, LEFT, DATA]))).toEqual([
      { lineNumber: 10, text: 'PRINT "HI";A+1.5:REM X' },
      { lineNumber: 20, text: 'IF A=1 THEN 10 ELSE GOTO 200' },
      { lineNumber: 200, text: 'A$=LEFT$(B$,2)' },
      { lineNumber: 1000, text: 'DATA 1,2' },
    ]);
  });

  it.each([['Level II', 0x1780, 0xC07C], ['Disk BASIC', 0x84EE, 0x9954]])(
    'finds the program of %s', (_name, keywords, pointer) => {
      expect(parseSegaBasic(memory([DATA], keywords, pointer))).toEqual([{ lineNumber: 1000, text: 'DATA 1,2' }]);
    });

  it('leaves graphics in a string or a remark as codes, not keywords', () => {
    const line = [0x0A, 0x01, 0, 0, 0, 0x91, 0x22, 0x9D, 0x80, 0x22, 0x3A, 0x90, 0x9D, 0x80, 0x82, 0x0D];
    expect(parseSegaBasic(memory([line]))[0].text).toBe('PRINT"{9D}{80}":REM{9D}{80}{82}');
  });

  it('stops where the program is overwritten, and shows nothing when BASIC is not there', () => {
    const broken = [...IF.slice(0, -1), 0x00];
    expect(parseSegaBasic(memory([HI, broken, DATA])).map(l => l.lineNumber)).toEqual([10]);
    expect(parseSegaBasic(memory([IF, HI])).map(l => l.lineNumber)).toEqual([20]);
    expect(parseSegaBasic(new Uint8Array(0x10000))).toEqual([]);
  });
});
