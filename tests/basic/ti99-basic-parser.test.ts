/**
 * The TI BASIC listing and variables. The sample program is Ninerpedia's
 * (https://www.ninerpedia.org/wiki/BASIC_file_formats). Every other line's bytes,
 * and what LIST and PRINT make of them, were read off a running Extended BASIC.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { formatTi99Number, parseTi99Basic, parseTi99BasicVariables, type Ti99BasicMemory } from '@/basic/ti99-basic-parser.ts';

const hex = (text: string): number[] => text.replace(/\s/g, '').match(/../g)!.map((b) => parseInt(b, 16));

let pad: Uint8Array, vram: Uint8Array, ram: Uint8Array, memory: Ti99BasicMemory;
beforeEach(() => {
  pad = new Uint8Array(0x100);
  vram = new Uint8Array(0x4000);
  ram = new Uint8Array(0x10000);
  memory = { pad, vram, cpu: (addr) => ram[addr] };
});
const pointer = (at: number, value: number): void => { pad.set([value >> 8, value & 0xFF], at); };

/** Put lines in the 32K as Extended BASIC does: the first at the top. */
function program(lines: readonly (readonly [number, string])[], top = 0xFFE7): void {
  let at = top + 1;
  const table: number[] = [];
  for (const [number, tokens] of lines) {
    const bytes = hex(tokens);
    at -= bytes.length + 1;
    ram.set([bytes.length, ...bytes], at);
    table.unshift(number >> 8, number & 0xFF, (at + 1) >> 8, (at + 1) & 0xFF);
  }
  ram.set(table, at - table.length);
  pointer(0x30, at - table.length);
  pointer(0x32, at - 1);
}

describe('the listing', () => {
  it('reads Ninerpedia\'s sample from video memory', () => {
    vram.set(hex(`0028 37a9 001e 37ac 0014 37b2 000a 37ca 028b00 0596524f5700
      17a2f0b7524f57b3c80131b6b5c70454455354b4524f5700 0e8c524f57bec80131b1c802323000`), 0x3798);
    pointer(0x30, 0x3798);
    pointer(0x32, 0x37A7);
    expect(parseTi99Basic(memory).map((l) => `${l.lineNumber} ${l.text}`)).toEqual([
      '10 FOR ROW=1 TO 20', '20 DISPLAY AT(ROW,1):"TEST";ROW', '30 NEXT ROW', '40 END',
    ]);
  });

  it.each([
    ['9cc241829cb741b6829cb541829cb441829cb34100', 'PRINT -A :: PRINT (A):: PRINT :A :: PRINT ;A :: PRINT ,A'],
    ['84b741b6b09cbdb741b600', 'IF (A)THEN PRINT NOT(A)'],
    ['84bdc241bab742b6b0c9006400', 'IF NOT-A OR(B)THEN 100'],
    ['8c49bec2c80131b1c2c80133b2c2c8013100', 'FOR I=-1 TO -3 STEP -1'],
    ['9cc70141c70142c801354300', 'PRINT "A""B" 5 C'],
    ['41bec80131836e6f746500', 'A=1 !note'],
    ['9c41b4c70158422400', 'PRINT A;"X" B$'],
    ['9cfd4eb541829ffd4eb5412400', 'PRINT #N:A :: OPEN #N:A$'],
    ['9c82b59c00', 'PRINT :: :PRINT'],
    ['9c41b4b5b5b54200', 'PRINT A;: : :B'],
    ['9c41b5829c00', 'PRINT A: :: PRINT'],
    ['8441b0819c00', 'IF A THEN ELSE PRINT'],
    ['94fdc8013182a9c70644534b312e5800', 'RESTORE #1 :: RUN "DSK1.X"'],
    ['9ccbc2c80131b4cab7c80131b600', 'PRINT ABS-1;EOF(1)'],
    ['4cbe4b824b24bec700824db7c80130b6bec80130824cbec2c80332353000', 'L=K :: K$="" :: M(0)=0 :: L=-250'],
    ['9a2048656c6c6f2c20576f726c6400', 'REM Hello, World'],
    ['4224bec707434154202258228200', 'B$="CAT ""X""" ::'],
    ['85a1c900d200', 'GO SUB 210'],
    ['a3c80423232e2300', 'IMAGE ##.#'],
  ])('%s', (tokens, text) => {
    program([[100, tokens]]);
    expect(parseTi99Basic(memory)).toEqual([{ lineNumber: 100, text }]);
  });

  it('is empty when there is no program', () => {
    pointer(0x30, 0xFFE7);
    pointer(0x32, 0xFFE7);
    expect(parseTi99Basic(memory)).toEqual([]);
  });

  it('is empty when a cartridge has the scratch pad for its own data', () => {
    expect(parseTi99Basic(memory)).toEqual([]);
    program([[100, '8b00'], [90, '8b00']]);      // lines out of order
    expect(parseTi99Basic(memory)).toEqual([]);
    program([[100, '8b01']]);                    // no 00 at the end of the line
    expect(parseTi99Basic(memory)).toEqual([]);
  });
});

describe('numbers', () => {
  it.each([
    ['0000 000000000000', '0'],
    ['4005 000000000000', '5'],
    ['bffd 000000000000', '-3'],
    ['4102 320000000000', '250'],
    ['440a 000000000000', '1000000000'],
    ['4501 000000000000', '1.E+10'],
    ['4501 172d43590100', '1.23457E+10'],
    ['4163 636363000000', '9999.9999'],
    ['4463 636363635a00', '1.E+10'],
    ['410c 223200000000', '1234.5'],
    ['c0fb 000000000000', '-.05'],
    ['3f21 212121212121', '.3333333333'],
    ['3f42 424242424243', '.6666666667'],
    ['3e21 212121212121', '.0033333333'],
    ['3d21 212121212121', '.0000333333'],
    ['3d03 212121212121', '3.33333E-06'],
    ['3c21 212121212121', '3.33333E-07'],
    ['3d0c 223200000000', '.000012345'],
    ['3c01 172d00000000', '1.2345E-08'],
    ['3b01 000000000000', '.0000000001'],
    ['3a0a 000000000000', '1.E-11'],
    ['3b01 172800000000', '1.234E-10'],
    ['3f63 636363636300', '1.'],
    ['3f09 636363636300', '.1'],
    ['4209 636363636300', '100000.'],
    ['7201 000000000000', '1.E+**'],
  ])('%s is %s', (bytes, text) => { expect(formatTi99Number(hex(bytes))).toBe(text); });
});

const shown = () => parseTi99BasicVariables(memory).map((v) => `${v.name}=${v.value ?? v.kind}`);

describe('variables', () => {
  /** Stopped in FOO: 100 X=7 :: A$="HI" :: DIM Q(2),W$(1)
   *  110 Q(1)=-250 :: CALL FOO(X,A$,Q(),W$(),(X))
   *  130 SUB FOO(Y,B$,R(),V$(),K)   140 Y=9 :: Z=1234.5 */
  it('a SUB\'s own and its caller\'s, with the values in the 32K', () => {
    pointer(0x30, 0xFFE7);
    pointer(0x32, 0xFFE7);
    pointer(0x3E, 0x3F81);
    const entries: [number, string][] = [
      [0x3F7D, '02 4849 02'], [0x3F81, '0001 3f8a 3f89 ff04 5a'], [0x3F8A, '0001 3f93 3f92 ff0c 4b'],
      [0x3F93, 'a102 3f9d 3f9b 3fda 5624'], [0x3F9D, '2101 3fa6 3fa5 3fe8 52'], [0x3FA6, 'a002 3fb0 3fae 3ff3 4224'],
      [0x3FB0, '2001 0000 3fb8 ff14 59'], [0x3FD4, '8102 3fe2 3fe0 0001 0000 0000 5724'],
      [0x3FE2, '0101 3fed 3fec 0002 ff1c 51'], [0x3FED, '8002 3ff7 3ff5 3f7e 4124'], [0x3FF7, '0001 0000 3fff ff34 58'],
    ];
    for (const [at, bytes] of entries) vram.set(hex(bytes), at);
    ram.set(hex('410c2232000000004007000000000000 ff34'), 0xFF04);
    ram.set(hex('4009'), 0xFF34);
    expect(shown()).toEqual(['Y=9', 'B$=HI', 'R(2)=array', 'V$(1)=array', 'K=7', 'Z=1234.5']);
    pointer(0x3E, 0x3FD4);
    expect(shown()).toEqual(['X=9', 'A$=HI', 'Q(2)=array', 'W$(1)=array']);
  });

  it('without the 32K, in their entries; a function is not one', () => {
    pointer(0x30, 0x3EC2);
    pointer(0x32, 0x3EF1);
    vram.set(hex('564649'), 0x3F00);
    vram.set(hex('0001 3d10 3f00 c0fb000000000000'), 0x3D00);
    vram.set(hex('4101 3d20 3f01 3f8f'), 0x3D10);
    vram.set(hex('8003 3d30 3f04 0000'), 0x3D20);
    vram.set(hex('434424'), 0x3F04);
    vram.set(hex('0001 0000 3f02 4004000000000000'), 0x3D30);
    pointer(0x3E, 0x3D00);
    expect(shown()).toEqual(['I=4', 'CD$=', 'V=-.05']);
  });

  it('none when the list does not hold together', () => {
    pointer(0x30, 0x3EC2);
    pointer(0x32, 0x3EF1);
    pointer(0x3E, 0x3D00);
    vram[0x3F00] = 0x41;
    vram.set(hex('0001 3d00 3f00'), 0x3D00);     // points to itself
    expect(shown()).toEqual([]);
    vram.set(hex('0001 0000 3f00 4004'), 0x3D00);
    expect(shown()).toEqual(['A=4']);
    vram[0x3F00] = 0x31;                         // a name cannot begin with a digit
    expect(shown()).toEqual([]);
  });
});
