/**
 * Color Computer BASIC parser tests.
 *
 * The fixtures are memory that Disk Extended Color BASIC 1.1 (on Color BASIC
 * 1.2) wrote: programs typed into it, then $19-$20 and the program and
 * variable areas dumped. The expected text is what the same ROMs showed for
 * them: LIST for the programs, PRINT for the numbers (PRINT 1/3 →
 * .333333333, 1234567890 → 1.23456789E+09, .001 → 1E-03, 1E38 → 1E+38).
 * The last test types a program into the ROMs and compares the parser with
 * LIST.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatCocoNumber, parseCocoBasic, parseCocoBasicVariables } from '@/basic/coco-basic-parser.ts';
import { CocoMachine } from '@/machines/coco/coco-machine.ts';
import type { SettingsView } from '@/machines/machine.ts';

const bytes = (hex: string) => hex.trim().split(/\s+/).map((h) => parseInt(h, 16));

/** A 64K address space holding `chunks` and BASIC's four pointers. */
function memory(ptrs: { txt: number; vars: number; arrays: number; end: number }, chunks: [number, string][]): Uint8Array {
  const mem = new Uint8Array(0x10000);
  const word = (a: number, v: number) => { mem[a] = v >> 8; mem[a + 1] = v & 0xFF; };
  word(0x19, ptrs.txt); word(0x1B, ptrs.vars); word(0x1D, ptrs.arrays); word(0x1F, ptrs.end);
  for (const [at, hex] of chunks) mem.set(bytes(hex), at);
  return mem;
}

// 10 IF A=1 THEN PRINT "HI" ELSE GOTO 20' NOTE
// 20 FOR I=1 TO 3 STEP 2:GOSUB 30:NEXT
// 30 A$=LEFT$("X",1)+HEX$(255):B=ATN(1)*-2.5E-3:DIR:REM DONE
// 40 C=1E10:D=.5:X1=0
// then, typed direct: A=12:B$="HELLO":C(2)=7.25:DIM D$(3,4):E%=1 (a ?SN
// ERROR at the %, after E was made).
const PROGRAM = memory({ txt: 0x2601, vars: 0x2687, arrays: 0x269C, end: 0x2747 }, [[0x2601, `
  26 24 00 0A 85 20 41 B3 31 20 A7 20 87 20 22 48 49 22 20 3A 84 20 81 A5 20 32 30 3A 83 20 4E 4F
  54 45 00 26 3E 00 14 80 20 49 B3 31 20 A5 20 33 20 A9 20 32 3A 81 A6 20 33 30 3A 8B 00 26 70 00
  1E 41 24 B3 FF 8E 28 22 58 22 2C 31 29 AB FF 9C 28 32 35 35 29 3A 42 B3 FF 94 28 31 29 AD AC 32
  2E 35 45 AC 33 3A CE 3A 82 20 44 4F 4E 45 00 26 85 00 28 43 B3 31 45 31 30 3A 44 B3 2E 35 3A 58
  31 B3 30 00 00 00
  41 00 84 40 00 00 00 42 80 05 00 7F FA 00 45 00 00 00 00 00 00
  43 00 00 3E 01 00 0B 00 00 00 00 00 00 00 00 00 00 83 68 00 00 00`], [0x26DA, `
  44 80 00 6D 02 00 05 00 04`], [0x7FFA, '48 45 4C 4C 4F']]);

// A=1/3:B=-123456789:C=1E38:D=.01:E=.0099:F=1E-39, typed direct.
const NUMBERS = memory({ txt: 0x2601, vars: 0x2603, arrays: 0x262D, end: 0x262D }, [[0x2601, `
  00 00
  41 00 7F 2A AA AA AB 42 00 9B EB 79 A2 A0 43 00 FF 16 76 99 53 44 00 7A 23 D7 0A 3E 45 00 7A 22
  33 9C 0E 46 00 00 20 00 00 00`]]);

describe('Color Computer BASIC listing', () => {
  it('lists a program as LIST shows it, with Color, Extended and Disk BASIC tokens', () => {
    expect(parseCocoBasic(PROGRAM)).toEqual([
      { lineNumber: 10, text: 'IF A=1 THEN PRINT "HI" ELSE GOTO 20\' NOTE' },
      { lineNumber: 20, text: 'FOR I=1 TO 3 STEP 2:GOSUB 30:NEXT' },
      { lineNumber: 30, text: 'A$=LEFT$("X",1)+HEX$(255):B=ATN(1)*-2.5E-3:DIR:REM DONE' },
      { lineNumber: 40, text: 'C=1E10:D=.5:X1=0' },
    ]);
  });

  it('keeps the text after REM and inside quotes as typed', () => {
    const mem = memory({ txt: 0x2601, vars: 0x2618, arrays: 0x2618, end: 0x2618 }, [[0x2601, `
      26 16 00 05 87 20 22 81 3A 84 22 3A 82 20 80 3A 84 41 20 83 00 00 00`]]);
    // 5 PRINT "<81>:<84>":REM <80>:<84>A <83>: tokens inside quotes or after
    // REM are not keywords, and a colon there is not ELSE's.
    expect(parseCocoBasic(mem)).toEqual([
      { lineNumber: 5, text: 'PRINT "\x81:\x84":REM \x80:\x84A \x83' },
    ]);
  });

  it('shows an unknown token as hex rather than dropping it', () => {
    const mem = memory({ txt: 0x2601, vars: 0x260B, arrays: 0x260B, end: 0x260B }, [[0x2601, `
      26 09 00 01 F0 FF A8 00 00 00`]]);
    expect(parseCocoBasic(mem)).toEqual([{ lineNumber: 1, text: '{F0}{FF}{A8}' }]);
  });

  it('gives up on pointers that do not describe a program', () => {
    expect(parseCocoBasic(memory({ txt: 0x0000, vars: 0x2600, arrays: 0x2600, end: 0x2600 }, []))).toEqual([]);
    expect(parseCocoBasic(memory({ txt: 0x2700, vars: 0x2600, arrays: 0x2600, end: 0x2600 }, []))).toEqual([]);
    expect(parseCocoBasic(new Uint8Array(0x100))).toEqual([]);
  });
});

describe('Color Computer BASIC variables', () => {
  it('reads numbers, strings and arrays (the last dimension stored first)', () => {
    expect(parseCocoBasicVariables(PROGRAM)).toEqual([
      { name: 'A', kind: 'number', value: '12' },
      { name: 'B$', kind: 'string', value: 'HELLO' },
      { name: 'E', kind: 'number', value: '0' },
      { name: 'C(10)', kind: 'array' },
      { name: 'D$(3,4)', kind: 'array' },
    ]);
  });

  it('prints numbers as PRINT does', () => {
    expect(parseCocoBasicVariables(NUMBERS).map((v) => `${v.name}=${v.value}`)).toEqual([
      'A=.333333333', 'B=-123456789', 'C=1E+38', 'D=.01', 'E=9.9E-03', 'F=0',
    ]);
  });

  it('formats the PRINT cases from the ROM', () => {
    // The bytes the ROM stored for A=123456789:B=1234567890:C=1E9:D=1E-10:
    // E=.001:F=1.5E-5:G=-.5:H=7.25:I=2/3*1E9, and what PRINT showed for them.
    const cases: [string, string][] = [
      ['9B 6B 79 A2 A0', '123456789'],
      ['9F 13 2C 05 A4', '1.23456789E+09'],
      ['9E 6E 6B 28 00', '1E+09'],
      ['5F 5B E6 FE D0', '1E-10'],
      ['77 03 12 6E 98', '1E-03'],
      ['70 7B A8 82 6B', '1.5E-05'],
      ['80 80 00 00 00', '-.5'],
      ['83 68 00 00 00', '7.25'],
      ['9E 1E F2 1A AB', '666666667'],
    ];
    for (const [hex, text] of cases) expect(formatCocoNumber(new Uint8Array(bytes(hex)), 0)).toBe(text);
  });
});

const CACHE = join(process.cwd(), 'mcp', '.cache', 'coco');
const romPath = (f: string): string => join(CACHE, f);
const romsAvailable = ['extbas11.rom', 'bas12.rom'].every((f) => existsSync(romPath(f)));

describe.skipIf(!romsAvailable)('Color Computer BASIC parser against the ROM', () => {
  it('lists a typed program exactly as LIST does', () => {
    const m = new CocoMachine('coco2', null);
    m.prepare({ get: <T>(_k: string, d: T): T => d } as SettingsView);
    const sys = new Uint8Array(0x4000);
    sys.set(readFileSync(romPath('extbas11.rom')), 0);
    sys.set(readFileSync(romPath('bas12.rom')), 0x2000);
    m.loadROM(sys);
    m.reset();
    for (let i = 0; i < 200; i++) m.tick();
    const lastLine = () => m.ocrScreenForMcp().split('\n').pop();
    const type = (text: string) => {
      m.typeText(text);
      for (let i = 0; i < 8000 && m.pasteRemaining > 0; i++) m.tick();
      for (let i = 0; i < 1500 && lastLine() !== 'OK'; i++) m.tick();
    };
    const program = [
      '10 PMODE 4,1:PCLS:SCREEN 1,1',
      '20 FOR A=0 TO 6.28 STEP .1:LINE(128,96)-(128+90*COS(A),96+90*SIN(A)),PSET:NEXT',
      '30 A$=STRING$(3,"*")+MID$("ABC",2)+CHR$(65):IF INKEY$="" THEN 30 ELSE CLS',
      "40 PRINT USING \"##.#\";PI:' A COMMENT",
      '50 DEF FN F(X)=X^2+1:PRINT FN F(3),JOYSTK(0) AND 1 OR NOT 2',
    ];
    // A program line prints nothing, so type them all with CLS behind them.
    type(`${program.join('\n')}\nCLS\n`);
    type('LIST\n');
    const screen = m.ocrScreenForMcp().split('\n');
    const listed = screen.slice(screen.indexOf('LIST') + 1);
    // The screen is 32 columns: LIST wraps a long line onto the next row.
    const wrapped = parseCocoBasic(m.memory.ram)
      .map((l) => `${l.lineNumber} ${l.text}`)
      .flatMap((l) => l.match(/.{1,32}/g)!);
    expect(listed.slice(0, wrapped.length)).toEqual(wrapped);
    expect(wrapped.join('')).toBe(program.join(''));
    m.destroy();
  });
});
