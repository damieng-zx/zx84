/**
 * 6809 disassembler. Every expectation is hand-assembled from the MC6809
 * datasheet's opcode map and indexed post-byte table (and hoglet67's
 * undocumented-opcode notes for the X-prefixed names), not produced by the
 * code under test.
 */

import { describe, it, expect } from 'vitest';
import { disasmOne, disassembleAroundPC, formatDisasmHtml, stripMarkers } from '@/debug/m6809/disasm.ts';

function at(bytes: number[], addr = 0x1000): { text: string; length: number; terminal: boolean } {
  const mem = new Uint8Array(0x10000);
  bytes.forEach((b, i) => { mem[(addr + i) & 0xFFFF] = b; });
  const dl = disasmOne(mem, addr);
  return { text: stripMarkers(dl.text), length: dl.length, terminal: dl.isTerminal };
}
const t = (bytes: number[], addr?: number): string => at(bytes, addr).text;
const len = (bytes: number[]): number => at(bytes).length;

describe('addressing modes', () => {
  it('immediate, direct and extended', () => {
    expect(at([0x86, 0x12])).toEqual({ text: 'LDA #$12', length: 2, terminal: false });
    expect(at([0x96, 0x34])).toEqual({ text: 'LDA <$34', length: 2, terminal: false });
    expect(at([0xB6, 0x12, 0x34])).toEqual({ text: 'LDA $1234', length: 3, terminal: false });
    expect(at([0xCC, 0xBE, 0xEF])).toEqual({ text: 'LDD #$BEEF', length: 3, terminal: false });
    expect(t([0x8E, 0xC8, 0x80])).toBe('LDX #$C880');
    expect(t([0xCE, 0x00, 0x01])).toBe('LDU #$0001');
  });

  it('indexed register field selects X, Y, U, S', () => {
    expect(t([0xA6, 0x84])).toBe('LDA ,X');
    expect(t([0xA6, 0xA4])).toBe('LDA ,Y');
    expect(t([0xA6, 0xC4])).toBe('LDA ,U');
    expect(t([0xA6, 0xE4])).toBe('LDA ,S');
  });

  it('5-bit offsets are signed', () => {
    expect(at([0xA6, 0x05])).toEqual({ text: 'LDA $05,X', length: 2, terminal: false });
    expect(t([0xA6, 0x0F])).toBe('LDA $0F,X');
    expect(t([0xA6, 0x10])).toBe('LDA -$10,X');
    expect(t([0xA6, 0x1F])).toBe('LDA -$01,X');
    expect(t([0xA6, 0x7F])).toBe('LDA -$01,S');
  });

  it('auto increment/decrement and accumulator offsets', () => {
    expect(t([0xA6, 0x80])).toBe('LDA ,X+');
    expect(t([0xA6, 0x81])).toBe('LDA ,X++');
    expect(t([0xA6, 0x82])).toBe('LDA ,-X');
    expect(t([0xA6, 0x83])).toBe('LDA ,--X');
    expect(t([0xA6, 0x85])).toBe('LDA B,X');
    expect(t([0xA6, 0x86])).toBe('LDA A,X');
    expect(t([0xA6, 0x8B])).toBe('LDA D,X');
    expect(len([0xA6, 0x81])).toBe(2);
  });

  it('8- and 16-bit constant offsets', () => {
    expect(at([0xA6, 0x88, 0xF0])).toEqual({ text: 'LDA -$10,X', length: 3, terminal: false });
    expect(t([0xA6, 0x88, 0x7F])).toBe('LDA $7F,X');
    expect(t([0xA6, 0x88, 0x80])).toBe('LDA -$80,X');
    expect(at([0xA6, 0x89, 0x12, 0x34])).toEqual({ text: 'LDA $1234,X', length: 4, terminal: false });
  });

  it('PC-relative offsets resolve against the address after the instruction', () => {
    // $1000: A6 8C 10 → next $1003 + $10.
    expect(t([0xA6, 0x8C, 0x10])).toBe('LDA $1013,PCR');
    // $1000: A6 8C F0 → $1003 - $10.
    expect(t([0xA6, 0x8C, 0xF0])).toBe('LDA $0FF3,PCR');
    // $1000: A6 8D FF FE → $1004 - 2.
    expect(at([0xA6, 0x8D, 0xFF, 0xFE])).toEqual({ text: 'LDA $1002,PCR', length: 4, terminal: false });
    // With a prefix the instruction is a byte longer: $1000: 10 AE 8C 02 → $1004 + 2.
    expect(t([0x10, 0xAE, 0x8C, 0x02])).toBe('LDY $1006,PCR');
  });

  it('indirect forms', () => {
    expect(t([0xA6, 0x94])).toBe('LDA [,X]');
    expect(t([0xA6, 0x91])).toBe('LDA [,X++]');
    expect(t([0xA6, 0x93])).toBe('LDA [,--X]');
    expect(t([0xA6, 0x98, 0x05])).toBe('LDA [$05,X]');
    expect(t([0xA6, 0xB9, 0x01, 0x00])).toBe('LDA [$0100,Y]');
    expect(at([0xA6, 0x9F, 0x12, 0x34])).toEqual({ text: 'LDA [$1234]', length: 4, terminal: false });
  });

  it('undefined post-bytes are flagged and sized as the core fetches them', () => {
    expect(at([0xA6, 0x87])).toEqual({ text: 'LDA ?,X', length: 2, terminal: false });
    expect(t([0xA6, 0x90])).toBe('LDA ?[,X+]');
    expect(at([0xA6, 0x8F, 0x12, 0x34])).toEqual({ text: 'LDA ?$1234', length: 4, terminal: false });
  });
});

describe('branches', () => {
  it('8-bit relative targets', () => {
    expect(at([0x20, 0xFE])).toEqual({ text: 'BRA $1000', length: 2, terminal: true });
    expect(at([0x26, 0x02])).toEqual({ text: 'BNE $1004', length: 2, terminal: false });
    expect(t([0x2F, 0x80])).toBe('BLE $0F82');
    expect(t([0x21, 0x00])).toBe('BRN $1002');
  });

  it('long branches', () => {
    expect(at([0x16, 0xFF, 0xFD])).toEqual({ text: 'LBRA $1000', length: 3, terminal: true });
    expect(at([0x17, 0x00, 0x10])).toEqual({ text: 'LBSR $1013', length: 3, terminal: false });
    expect(at([0x10, 0x27, 0x00, 0x10])).toEqual({ text: 'LBEQ $1014', length: 4, terminal: false });
    expect(t([0x10, 0x26, 0xFF, 0xFC])).toBe('LBNE $1000');
    // $10 $20 is the undocumented long BRA.
    expect(at([0x10, 0x20, 0x00, 0x00])).toEqual({ text: 'LBRA $1004', length: 4, terminal: true });
  });

  it('calls and jumps', () => {
    expect(at([0x8D, 0x10])).toEqual({ text: 'BSR $1012', length: 2, terminal: false });
    expect(at([0xBD, 0xF1, 0x92])).toEqual({ text: 'JSR $F192', length: 3, terminal: false });
    expect(t([0x9D, 0x20])).toBe('JSR <$20');
    expect(at([0x7E, 0xF0, 0x00])).toEqual({ text: 'JMP $F000', length: 3, terminal: true });
    expect(at([0x6E, 0x84])).toEqual({ text: 'JMP ,X', length: 2, terminal: true });
    expect(at([0x0E, 0x10])).toEqual({ text: 'JMP <$10', length: 2, terminal: true });
  });
});

describe('page 2 and page 3', () => {
  it('16-bit registers', () => {
    expect(at([0x10, 0x8E, 0x12, 0x34])).toEqual({ text: 'LDY #$1234', length: 4, terminal: false });
    expect(t([0x10, 0xCE, 0xCB, 0xEA])).toBe('LDS #$CBEA');
    expect(t([0x10, 0x83, 0x00, 0x01])).toBe('CMPD #$0001');
    expect(t([0x10, 0x8C, 0x00, 0x01])).toBe('CMPY #$0001');
    expect(t([0x11, 0x83, 0x00, 0x01])).toBe('CMPU #$0001');
    expect(t([0x11, 0x8C, 0x00, 0x01])).toBe('CMPS #$0001');
    expect(t([0x10, 0x9F, 0x12])).toBe('STY <$12');
    expect(t([0x10, 0xDF, 0x12])).toBe('STS <$12');
    expect(t([0x10, 0xEE, 0x84])).toBe('LDS ,X');
    expect(t([0x10, 0xBE, 0x12, 0x34])).toBe('LDY $1234');
    expect(t([0x11, 0xB3, 0x12, 0x34])).toBe('CMPU $1234');
  });

  it('software interrupts', () => {
    expect(at([0x3F])).toEqual({ text: 'SWI', length: 1, terminal: true });
    expect(at([0x10, 0x3F])).toEqual({ text: 'SWI2', length: 2, terminal: true });
    expect(at([0x11, 0x3F])).toEqual({ text: 'SWI3', length: 2, terminal: true });
  });

  it('opcodes the page does not define run as their page-1 selves', () => {
    expect(at([0x10, 0x86, 0x12])).toEqual({ text: 'LDA #$12', length: 3, terminal: false });
    expect(t([0x11, 0x8E, 0x12, 0x34])).toBe('LDX #$1234');
    expect(t([0x10, 0xCC, 0x12, 0x34])).toBe('LDD #$1234');
    expect(t([0x11, 0xCE, 0x12, 0x34])).toBe('LDU #$1234');
  });

  it('only the first of several prefixes picks the page', () => {
    expect(at([0x10, 0x10, 0x86, 0x12])).toEqual({ text: 'LDA #$12', length: 4, terminal: false });
    expect(at([0x11, 0x10, 0x83, 0x12, 0x34])).toEqual({ text: 'CMPU #$1234', length: 5, terminal: false });
  });
});

describe('register and stack operands', () => {
  it('PSHS/PULS list CC,A,B,DP,X,Y,U,PC in bit order', () => {
    expect(t([0x34, 0x16])).toBe('PSHS A,B,X');
    expect(t([0x34, 0x40])).toBe('PSHS U');
    expect(t([0x34, 0xFF])).toBe('PSHS CC,A,B,DP,X,Y,U,PC');
    expect(at([0x35, 0x96])).toEqual({ text: 'PULS A,B,X,PC', length: 2, terminal: true });
    expect(at([0x35, 0x16])).toEqual({ text: 'PULS A,B,X', length: 2, terminal: false });
  });

  it('PSHU/PULU name S in bit 6', () => {
    expect(t([0x36, 0x40])).toBe('PSHU S');
    expect(at([0x37, 0x80])).toEqual({ text: 'PULU PC', length: 2, terminal: true });
  });

  it('TFR/EXG register codes', () => {
    expect(t([0x1F, 0x89])).toBe('TFR A,B');
    expect(t([0x1E, 0x01])).toBe('EXG D,X');
    expect(t([0x1F, 0xAB])).toBe('TFR CC,DP');
    expect(t([0x1F, 0x34])).toBe('TFR U,S');
    expect(t([0x1F, 0x6A])).toBe('TFR ?,CC');
    expect(at([0x1F, 0x15]).terminal).toBe(true);  // TFR X,PC
    expect(at([0x1E, 0x51]).terminal).toBe(true);  // EXG PC,X
    expect(at([0x1F, 0x51]).terminal).toBe(false); // TFR PC,X
  });

  it('condition-code immediates', () => {
    expect(t([0x1C, 0xEF])).toBe('ANDCC #$EF');
    expect(t([0x1A, 0x50])).toBe('ORCC #$50');
    expect(at([0x3C, 0xEF])).toEqual({ text: 'CWAI #$EF', length: 2, terminal: false });
  });
});

describe('inherent and read-modify-write', () => {
  it('accumulator forms', () => {
    expect(at([0x4F])).toEqual({ text: 'CLRA', length: 1, terminal: false });
    expect(t([0x5F])).toBe('CLRB');
    expect(t([0x43])).toBe('COMA');
    expect(t([0x58])).toBe('ASLB');
    expect(t([0x4D])).toBe('TSTA');
  });

  it('memory forms', () => {
    expect(t([0x0F, 0x12])).toBe('CLR <$12');
    expect(t([0x6C, 0x84])).toBe('INC ,X');
    expect(t([0x7A, 0xC8, 0x00])).toBe('DEC $C800');
  });

  it('control', () => {
    expect(at([0x39])).toEqual({ text: 'RTS', length: 1, terminal: true });
    expect(at([0x3B])).toEqual({ text: 'RTI', length: 1, terminal: true });
    expect(t([0x3A])).toBe('ABX');
    expect(t([0x3D])).toBe('MUL');
    expect(t([0x19])).toBe('DAA');
    expect(t([0x1D])).toBe('SEX');
    expect(t([0x13])).toBe('SYNC');
    expect(t([0x12])).toBe('NOP');
  });

  it('16-bit ALU on page 1', () => {
    expect(t([0x83, 0x00, 0x01])).toBe('SUBD #$0001');
    expect(t([0xC3, 0x00, 0x01])).toBe('ADDD #$0001');
    expect(t([0x8C, 0x00, 0x01])).toBe('CMPX #$0001');
    expect(t([0xED, 0x84])).toBe('STD ,X');
    expect(t([0xFF, 0x12, 0x34])).toBe('STU $1234');
    expect(t([0xBF, 0x12, 0x34])).toBe('STX $1234');
  });
});

describe('undocumented opcodes', () => {
  it('aliases read as the instruction they alias', () => {
    expect(t([0x01, 0x12])).toBe('NEG <$12');
    expect(t([0x45])).toBe('LSRA');
    expect(t([0x1B])).toBe('NOP');
    expect(t([0x41])).toBe('NEGA');
  });

  it('hoglet67-named behaviours', () => {
    expect(t([0x02, 0x12])).toBe('XNC <$12');
    expect(t([0x0B, 0x12])).toBe('XDEC <$12');
    expect(t([0x4E])).toBe('XCLRA');
    expect(t([0x5E])).toBe('XCLRB');
    expect(t([0x38, 0xEF])).toBe('XANDCC #$EF');
    expect(at([0x3E])).toEqual({ text: 'XRES', length: 1, terminal: true });
    expect(at([0x10, 0x3E])).toEqual({ text: 'XSWI2', length: 2, terminal: true });
    expect(at([0x11, 0x3E])).toEqual({ text: 'XFIRQ', length: 2, terminal: true });
    expect(t([0x10, 0xC3, 0x00, 0x01])).toBe('XADDD #$0001');
    expect(t([0x11, 0xC3, 0x00, 0x01])).toBe('XADDU #$0001');
    // $18 reads the next byte without consuming it.
    expect(at([0x18, 0x00])).toEqual({ text: 'X18', length: 1, terminal: false });
  });

  it('halt-and-catch-fire', () => {
    expect(at([0x14])).toEqual({ text: 'HCF', length: 1, terminal: true });
    expect(at([0x15])).toEqual({ text: 'HCF', length: 1, terminal: true });
    expect(at([0xCD])).toEqual({ text: 'HCF', length: 1, terminal: true });
  });

  it('store-immediate forms take the bytes the core consumes', () => {
    expect(at([0x87, 0x12])).toEqual({ text: 'XSTA #$12', length: 2, terminal: false });
    expect(t([0xC7, 0x12])).toBe('XSTB #$12');
    expect(at([0x8F, 0x12, 0x34])).toEqual({ text: 'XSTX #$1234', length: 3, terminal: false });
    expect(t([0xCF, 0x12, 0x34])).toBe('XSTU #$1234');
    expect(at([0x10, 0x8F, 0x12, 0x34])).toEqual({ text: 'XSTY #$1234', length: 4, terminal: false });
    expect(t([0x10, 0xCF, 0x12, 0x34])).toBe('XSTS #$1234');
  });
});

describe('around PC', () => {
  // $1000: LDA #$01 (2) · LDX $C880 (3) · LDY #$0010 (4) · STA ,X+ (2)
  //        LEAY -$01,Y (2) · BNE $100B (2) · RTS (1)
  const prog = [
    0x86, 0x01, 0xBE, 0xC8, 0x80, 0x10, 0x8E, 0x00, 0x10, 0xA7, 0x80, 0x31, 0x3F, 0x26, 0xFA, 0x39,
  ];
  const mem = new Uint8Array(0x10000);
  prog.forEach((b, i) => { mem[0x1000 + i] = b; });
  const starts = [0x1000, 0x1002, 0x1005, 0x1009, 0x100B, 0x100D, 0x100F];

  it('BNE target is the STA', () => {
    expect(stripMarkers(disasmOne(mem, 0x100D).text)).toBe('BNE $1009');
  });

  it('puts PC after the instructions before it, on their boundaries', () => {
    const lines = disassembleAroundPC(mem, 0x100B, 6, 3);
    expect(lines.map(l => l.addr)).toEqual([0x1002, 0x1005, 0x1009, 0x100B, 0x100D, 0x100F]);
  });

  it('starts at PC when there is nothing before it', () => {
    const lines = disassembleAroundPC(mem, 0x1000, 3, 0);
    expect(lines.map(l => l.addr)).toEqual(starts.slice(0, 3));
  });
});

describe('formatting', () => {
  it('marks values and addresses for colouring and the current line', () => {
    const mem = new Uint8Array(0x10000);
    mem.set([0x86, 0x12, 0xB7, 0xD0, 0x00], 0x2000);
    const lines = [disasmOne(mem, 0x2000), disasmOne(mem, 0x2002)];
    const html = formatDisasmHtml(lines, mem, 0x2002, new Set([0x2000]));
    expect(html).toContain('<div class="d-line d-bp" data-addr="8192">');
    expect(html).toContain('<div class="d-line d-cur" data-addr="8194">');
    expect(html).toContain('LDA #<span class="d-val">$12</span>');
    expect(html).toContain('STA <span class="d-adr">$D000</span>');
  });
});
