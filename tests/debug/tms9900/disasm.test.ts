/**
 * TMS9900 disassembler. Encodings are assembled by hand from the instruction
 * formats in TI's TMS 9900 data manual (section 3.5).
 */

import { describe, it, expect } from 'vitest';
import { TMS9900 } from '@/cores/tms9900.ts';
import { disasmOne, disassembleAroundPC, formatDisasmHtml, stripMarkers } from '@/debug/tms9900/disasm.ts';

function image(words: number[], at = 0x1000): Uint8Array {
  const mem = new Uint8Array(0x10000);
  words.forEach((w, i) => { mem[(at + i * 2) & 0xFFFF] = w >> 8; mem[(at + i * 2 + 1) & 0xFFFF] = w & 0xFF; });
  return mem;
}
const dis = (...words: number[]): [string, number, boolean] => {
  const l = disasmOne(image(words), 0x1000);
  return [stripMarkers(l.text), l.length, l.isTerminal];
};

describe('TMS9900 disassembly', () => {
  it.each<[number[], string, number]>([
    [[0xC081], 'MOV R1,R2', 2],
    [[0xD0B1], 'MOVB *R1+,R2', 2],
    [[0xC820, 0x8300, 0x8302], 'MOV @>8300,@>8302', 6],
    [[0xC8A1, 0x0010, 0x0020], 'MOV @>0010(R1),@>0020(R2)', 6],
    // Only the destination has an operand word, and it is indexed by R2.
    [[0xA891, 0x0004], 'A *R1,@>0004(R2)', 4],
    [[0x8081], 'C R1,R2', 2], [[0x9081], 'CB R1,R2', 2],
    [[0x6081], 'S R1,R2', 2], [[0xF081], 'SOCB R1,R2', 2], [[0x5081], 'SZCB R1,R2', 2],
    [[0x2081], 'COC R1,R2', 2], [[0x3881], 'MPY R1,R2', 2],
    [[0x2C60, 0x3456], 'XOP @>3456,1', 4],
    [[0x3001], 'LDCR R1,16', 2], [[0x3601], 'STCR R1,8', 2],
    [[0x1000], 'NOP', 2], [[0x10FF], 'JMP >1000', 2], [[0x1305], 'JEQ >100C', 2],
    [[0x1DFF], 'SBO -1', 2], [[0x1F02], 'TB 2', 2],
    [[0x0A31], 'SLA R1,3', 2], [[0x0B01], 'SRC R1,R0', 2],
    [[0x0420, 0x3000], 'BLWP @>3000', 4], [[0x069B], 'BL *R11', 2], [[0x0741], 'ABS R1', 2],
    [[0x0201, 0xCAFE], 'LI R1,>CAFE', 4], [[0x0281, 5], 'CI R1,>0005', 4],
    [[0x02A1], 'STWP R1', 2], [[0x02C1], 'STST R1', 2],
    [[0x02E0, 0x83E0], 'LWPI >83E0', 4], [[0x0300, 2], 'LIMI >0002', 4],
    [[0x0340], 'IDLE', 2], [[0x03E0], 'LREX', 2],
    [[0x0000], 'DATA >0000', 2], [[0x0320], 'DATA >0320', 2], [[0x0780], 'DATA >0780', 2],
    [[0x0C00], 'DATA >0C00', 2],
  ])('%j is %s', (words, text, length) => {
    expect(dis(...words).slice(0, 2)).toEqual([text, length]);
  });

  it('marks what never falls through, and NOP (JMP to the next word) does', () => {
    expect([dis(0x045B)[2], dis(0x10FF)[2], dis(0x0380)[2]]).toEqual([true, true, true]);
    expect([dis(0x1000)[2], dis(0x069B)[2], dis(0x1301)[2]]).toEqual([false, false, false]);
  });

  it('wraps at the top of memory', () => {
    const l = disasmOne(image([0x0201, 0xCAFE], 0xFFFE), 0xFFFE);
    expect(stripMarkers(l.text)).toBe('LI R1,>CAFE');
  });

  it('lines up on pc after a multi-word instruction', () => {
    const lines = disassembleAroundPC(image([0xC820, 0x8300, 0x8302, 0x045B]), 0x1006, 8, 2);
    expect(lines.map(l => l.addr)).toContain(0x1006);
    expect(lines.map(l => l.addr)).not.toContain(0x1002);
  });

  it('escapes TI hexadecimal marks in the pane', () => {
    const mem = image([0x0201, 0xCAFE]);
    const html = formatDisasmHtml([disasmOne(mem, 0x1000)], mem, 0x1000);
    expect(html).toContain('<span class="d-val">&gt;CAFE</span>');
  });

  it('gives every opcode the length the CPU fetches', () => {
    const mem = new Uint8Array(0x10000);
    const cpu = new TMS9900();
    let fetched = 0;
    let op = 0;
    // Operand words read as zero, so nothing but a fetch comes from >1000-1005.
    cpu.readWord = a => { if (a >= 0x1000 && a < 0x1006) { fetched++; return a === 0x1000 ? op : 0; } return 0; };
    const wrong: string[] = [];
    for (op = 0; op < 0x10000; op++) {
      if ((op & 0xFFC0) === 0x0480) continue; // X: its length is its target's
      cpu.pc = 0x1000; cpu.wp = 0x2000; cpu.st = 0; cpu.idle = false;
      fetched = 0;
      cpu.step();
      mem[0x1000] = op >> 8; mem[0x1001] = op & 0xFF;
      if (disasmOne(mem, 0x1000).length !== fetched * 2) wrong.push(op.toString(16));
    }
    expect(wrong).toEqual([]);
  });
});
