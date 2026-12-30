/**
 * The 8048 disassembler against the code table and instruction descriptions in
 * Intel's MCS-48 Family User's Manual (July 1978, chapter 4).
 */

import { describe, it, expect } from 'vitest';
import { disasmOne, disassembleAroundPC, opcodeLength, stripMarkers } from '@/debug/mcs48/disasm.ts';

function text(bytes: number[], at = 0): string {
  const mem = new Uint8Array(0x10000);
  mem.set(bytes, at);
  return stripMarkers(disasmOne(mem, at).text);
}

describe('8048 disassembler', () => {
  it.each([
    [[0x23, 0xB8], 'MOV A,#$B8'],
    [[0xB8, 0x3F], 'MOV R0,#$3F'],
    [[0xB1, 0x01], 'MOV @R1,#$01'],
    [[0x80], 'MOVX A,@R0'],
    [[0x91], 'MOVX @R1,A'],
    [[0xE3], 'MOVP3 A,@A'],
    [[0x31], 'XCHD A,@R1'],
    [[0x99, 0xF7], 'ANL P1,#$F7'],
    [[0x8A, 0x10], 'ORL P2,#$10'],
    [[0x0E], 'MOVD A,P6'],
    [[0x3C], 'MOVD P4,A'],
    [[0x9F], 'ANLD P7,A'],
    [[0x08], 'INS A,BUS'],
    [[0x75], 'ENT0 CLK'],
    [[0xDF], 'XRL A,R7'],
    [[0x01], 'DB $01'],
    [[0xF3], 'DB $F3'],
  ])('%j', (bytes, want) => {
    expect(text(bytes)).toBe(want);
  });

  it('JMP and CALL take three address bits from the opcode, and the bank from where they are', () => {
    expect(text([0xE4, 0x12], 0x100)).toBe('JMP $712');
    expect(text([0x34, 0x12], 0x900)).toBe('CALL $912');
  });

  it('a conditional target is in the page of its address byte', () => {
    expect(text([0xB2, 0x40], 0x120)).toBe('JB5 $140');
    expect(text([0xEF, 0x40], 0x1FF)).toBe('DJNZ R7,$240');
  });

  it('says where control does not fall through', () => {
    const mem = Uint8Array.from([0x04, 0, 0x83, 0x93, 0xB3, 0x14, 0, 0x96, 0]);
    expect([0, 2, 3, 4, 5, 7].map(a => disasmOne(mem, a).isTerminal))
      .toEqual([true, true, true, true, false, false]);
  });

  it('marks exactly the opcodes the code table leaves out', () => {
    // The code table's gaps on the 8048.
    const undefinedOps = [0x01, 0x06, 0x0B, 0x22, 0x33, 0x38, 0x3B, 0x63, 0x66, 0x73, 0x82, 0x87, 0x8B, 0x9B,
      0xA2, 0xA6, 0xB7, 0xC0, 0xC1, 0xC2, 0xC3, 0xD6, 0xE0, 0xE1, 0xE2, 0xF3];
    const got = Array.from({ length: 256 }, (_, op) => op).filter(op => text([op, 0]).startsWith('DB '));
    expect(got).toEqual(undefinedOps);
  });

  it('two-byte opcodes', () => {
    expect([0x23, 0x04, 0x12, 0x88, 0xEA, 0xB0].map(opcodeLength)).toEqual([2, 2, 2, 2, 2, 2]);
    expect([0x80, 0xA3, 0x16 - 1, 0xB3].map(opcodeLength)).toEqual([1, 1, 1, 1]);
  });

  it('puts the pc about six lines down, in step with it', () => {
    const mem = new Uint8Array(0x10000);
    for (let a = 0; a < 0x40; a += 2) mem.set([0x23, 0x00], a);
    const lines = disassembleAroundPC(mem, 0x20, 12, 6);
    expect(lines).toHaveLength(12);
    expect(lines[6].addr).toBe(0x20);
  });
});
