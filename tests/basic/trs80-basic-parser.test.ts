/**
 * TRS-80 Level II BASIC parser tests.
 *
 * The fixtures are memory the real Level II ROM wrote: programs typed into
 * it and RUN, then 40A4-40FD and the program and variable areas dumped. The
 * expected text is what the same ROM showed for them: LIST for the
 * programs, PRINT for the numbers (PRINT 1/3 → .333333, 1E6 → 1E+06,
 * 1/1000 → 1E-03, 1#/3 → .3333333333333333, 1D16 → 1D+16). The last test
 * types a program into the ROM and compares the parser with LIST.
 */

import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { formatTrs80Float, parseTrs80Basic, parseTrs80BasicVariables } from '@/basic/trs80-basic-parser.ts';
import { Trs80Machine } from '@/machines/trs80/trs80-machine.ts';
import { trs80ScreenText } from '@/ocr/trs80.ts';

const bytes = (hex: string) => hex.trim().split(/\s+/).map(h => parseInt(h, 16));

/** A 64K address space holding `chunks` and BASIC's four pointers. */
function memory(ptrs: { txt: number; vars: number; arrays: number; end: number }, chunks: [number, string][]): Uint8Array {
  const mem = new Uint8Array(0x10000);
  const word = (a: number, v: number) => { mem[a] = v & 0xFF; mem[a + 1] = v >> 8; };
  word(0x40A4, ptrs.txt); word(0x40F9, ptrs.vars); word(0x40FB, ptrs.arrays); word(0x40FD, ptrs.end);
  for (const [at, hex] of chunks) mem.set(bytes(hex), at);
  return mem;
}

// 10 A=1.5:B%=-7:C$="HI":D#=1/3:IF A>1 THEN PRINT "X" ELSE PRINT "Y" ' COMMENT
// 20 DIM E(3),F$(2,4):E(2)=9:F$(1,3)="Z":FOR I=1 TO 10 STEP 2:NEXT
// 30 GOTO 10:X=23:REM TAIL
// RUN, as far as line 30's GOTO 10 and line 20's second DIM (?DD ERROR).
const PROGRAM_1 = memory({ txt: 0x42E9, vars: 0x4379, arrays: 0x439D, end: 0x43EC }, [[0x42E9, `
  2b 43 0a 00 41 d5 31 2e 35 3a 42 25 d5 ce 37 3a 43 24 d5 22 48 49 22 3a 44 23 d5 31 d0 33 3a 8f
  20 41 d4 31 20 ca 20 b2 20 22 58 22 20 3a 95 20 b2 20 22 59 22 20 3a 93 fb 20 43 4f 4d 4d 45 4e
  54 00 62 43 14 00 8a 20 45 28 33 29 2c 46 24 28 32 2c 34 29 3a 45 28 32 29 d5 39 3a 46 24 28 31
  2c 33 29 d5 22 5a 22 3a 81 20 49 d5 31 20 bd 20 31 30 20 cc 20 32 3a 87 00 77 43 1e 00 8d 20 31
  30 3a 58 d5 32 33 3a 93 20 54 41 49 4c 00 00 00
  04 00 49 00 00 30 84 04 00 41 00 00 40 81 02 00 42 f9 ff 03 00 43 02 fd 42 08 00 44 00 00 00 00
  ab aa 2a 7f 04 00 45 13 00 01 04 00 00 00 00 00 00 00 00 00 00 00 10 84 00 00 00 00 03 00 46 32
  00 02 05 00 03 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
  00 00 00 00 01 4e 43 00 00 00 00 00 00 00 00 00 00 00 00`]]);

// 10 A=1/3:B=1E6:C=999999:D=1/100:E=1/1000  20 F=-2.5:G#=1#/3:H#=1D16:I#=2#/7:J=0
// 30 K%=-32768:AB$="":ZZ=123.456, RUN: the variables only.
const NUMBERS = memory({ txt: 0x4300, vars: 0x4385, arrays: 0x43E9, end: 0x43E9 }, [[0x4385, `
  04 00 41 ab aa 2a 7f 04 00 42 00 24 74 94 04 00 43 f0 23 74 94 04 00 44 0a d7 23 7a 04 00 45 6f
  12 03 77 04 00 46 00 00 a0 82 08 00 47 ab aa aa aa aa aa 2a 7f 08 00 48 00 00 04 bf c9 1b 0e b6
  08 00 49 92 24 49 92 24 49 12 7f 04 00 4a 00 00 12 00 02 00 4b 00 80 03 42 41 00 4d 43 04 5a 5a
  78 e9 76 87`]]);

describe('the Level II program listing', () => {
  it('lists every line as LIST does, without the colons before ELSE and \'', () => {
    expect(parseTrs80Basic(PROGRAM_1)).toEqual([
      { lineNumber: 10, text: 'A=1.5:B%=-7:C$="HI":D#=1/3:IF A>1 THEN PRINT "X" ELSE PRINT "Y" \' COMMENT' },
      { lineNumber: 20, text: 'DIM E(3),F$(2,4):E(2)=9:F$(1,3)="Z":FOR I=1 TO 10 STEP 2:NEXT' },
      { lineNumber: 30, text: 'GOTO 10:X=23:REM TAIL' },
    ]);
  });

  it('keeps token-valued bytes inside quotes as characters', () => {
    // 10 PRINT"<80><D5>"
    const mem = memory({ txt: 0x42E9, vars: 0x42F5, arrays: 0x42F5, end: 0x42F5 },
      [[0x42E9, 'f3 42 0a 00 b2 22 80 d5 22 00 00 00']]);
    expect(parseTrs80Basic(mem)).toEqual([{ lineNumber: 10, text: 'PRINT"\x80\xD5"' }]);
  });

  it('lists the last token, the bare apostrophe FB, and marks bytes past it', () => {
    const mem = memory({ txt: 0x42E9, vars: 0x42F3, arrays: 0x42F3, end: 0x42F3 },
      [[0x42E9, 'f1 42 05 00 fb 41 fc 00 00 00']]);
    expect(parseTrs80Basic(mem)).toEqual([{ lineNumber: 5, text: "'A{FC}" }]);
  });

  it('stops at a link that does not land after its own line', () => {
    const mem = new Uint8Array(PROGRAM_1);
    mem[0x432C] = 0x42;   // line 20's link (4362) now points back to 4262
    expect(parseTrs80Basic(mem).map(l => l.lineNumber)).toEqual([10]);
  });

  it('is empty with no program (the link at TXTTAB is 0000)', () => {
    const mem = memory({ txt: 0x42E9, vars: 0x42EB, arrays: 0x42EB, end: 0x42EB }, [[0x42E9, '00 00']]);
    expect(parseTrs80Basic(mem)).toEqual([]);
  });
});

describe('the Level II variables', () => {
  it('reads each type, the name second letter first, and the arrays with their DIM bounds', () => {
    expect(parseTrs80BasicVariables(PROGRAM_1)).toEqual([
      { name: 'I', kind: 'number', value: '11' },
      { name: 'A', kind: 'number', value: '1.5' },
      { name: 'B%', kind: 'number', value: '-7' },
      { name: 'C$', kind: 'string', value: 'HI' },
      // 1/3 is worked out as a single, then widened: PRINT D# shows the same.
      { name: 'D#', kind: 'number', value: '.3333333432674408' },
      { name: 'E(3)', kind: 'array' },
      { name: 'F$(2,4)', kind: 'array' },
    ]);
  });

  it('prints numbers as PRINT does', () => {
    const vars = parseTrs80BasicVariables(NUMBERS);
    const value = (name: string) => vars.find(v => v.name === name)?.value;
    expect(value('A')).toBe('.333333');
    expect(value('B')).toBe('1E+06');
    expect(value('C')).toBe('999999');
    expect(value('D')).toBe('.01');
    expect(value('E')).toBe('1E-03');
    expect(value('F')).toBe('-2.5');
    expect(value('G#')).toBe('.3333333333333333');
    expect(value('H#')).toBe('1D+16');
    expect(value('I#')).toBe('.2857142857142857');
    expect(value('J')).toBe('0');                      // exponent 00, whatever the mantissa
    expect(value('K%')).toBe('-32768');
    expect(value('AB$')).toBe('');
    expect(value('ZZ')).toBe('123.456');
  });

  it('formats a single from its four bytes: the mantissa sign bit set is negative', () => {
    // 1.5 is 00 00 40 81; with the sign bit, -1.5.
    expect(formatTrs80Float(new Uint8Array(bytes('00 00 c0 81')), 0, 4)).toBe('-1.5');
  });

  it('stops at a type it does not know', () => {
    const mem = new Uint8Array(NUMBERS);
    mem[0x438C] = 0x05;   // B's type byte
    expect(parseTrs80BasicVariables(mem)).toEqual([{ name: 'A', kind: 'number', value: '.333333' }]);
  });
});

const ROM = join(import.meta.dirname, '../../mcp/.cache/trs80/level2.rom');

describe.skipIf(!existsSync(ROM))('the parser against the ROM\'s own LIST', () => {
  it('matches LIST line for line', () => {
    const m = new Trs80Machine('trs80m1', null);
    m.loadROM(new Uint8Array(readFileSync(ROM)));
    m.reset();
    const type = (s: string) => {
      for (const ch of s) { m.keyboard.charDown(ch); m.runUntil(3); m.keyboard.charUp(ch); m.runUntil(3); }
    };
    m.runUntil(30);
    type('\n');
    m.runUntil(160);
    const program = [
      '10 CLS:FOR X=0 TO 127:SET(X,0):NEXT X',
      '20 INPUT "NAME";N$:PRINT@ 64,LEFT$(N$,3);STRING$(4,"*")',
      '30 ON ERROR GOTO 100:Y=PEEK(16396) AND 255 OR 1',
      '100 IF Y<>0 THEN 30 ELSE END \'DONE',
    ];
    for (const line of program) { type(`${line}\n`); m.runUntil(40); }
    type('CLS:LIST\n');
    m.runUntil(30);
    const screen = trs80ScreenText(m.memory.getVram(), false);
    const listed = parseTrs80Basic(m.memory.snapshot()).map(l => `${l.lineNumber} ${l.text}`);
    expect(listed).toEqual(program);
    for (const line of listed) expect(screen.replace(/\n/g, '')).toContain(line);
  });
});
