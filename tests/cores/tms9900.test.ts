/**
 * TMS9900 core. Expected clocks and memory accesses are Table 3 and address
 * modification Tables A and B of TI's TMS 9900 Microprocessor Data Manual (May
 * 1976, section 3.6); status rules are its section 3.4; results are worked out
 * by hand.
 */

import { describe, it, expect } from 'vitest';
import {
  TMS9900, External, ST_AGT, ST_C, ST_EQ, ST_LGT, ST_OP, ST_OV, ST_X,
} from '@/cores/tms9900.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

const PC = 0x1000;
const WP = 0x2000;

function machine(words: number[], regs: Record<number, number> = {}) {
  const mem = new Uint16Array(0x8000);
  const cpu = new TMS9900();
  const log: string[] = [];
  const cru = new Uint8Array(4096);
  cpu.readWord = a => { log.push(`r${a.toString(16)}`); return mem[a >> 1]; };
  cpu.writeWord = (a, v) => { log.push(`w${a.toString(16)}`); mem[a >> 1] = v; };
  cpu.cruIn = b => cru[b];
  cpu.cruOut = (b, v) => { cru[b] = v; };
  words.forEach((w, i) => { mem[(PC >> 1) + i] = w; });
  for (const [r, v] of Object.entries(regs)) mem[(WP >> 1) + Number(r)] = v;
  cpu.pc = PC;
  cpu.wp = WP;
  cpu.tStates = 0;
  return {
    cpu, mem, log, cru,
    r: (n: number) => mem[(WP >> 1) + n],
    at: (a: number) => mem[a >> 1],
    put: (a: number, v: number) => { mem[a >> 1] = v; },
  };
}

/** Run one instruction and give [clocks, accesses]. */
function cost(words: number[], regs: Record<number, number> = {}): [number, number] {
  const m = machine(words, regs);
  m.cpu.step();
  return [m.cpu.tStates, m.log.length];
}

const FLAGS = ST_LGT | ST_AGT | ST_EQ | ST_C | ST_OV | ST_OP;

describe('instruction timing (Table 3)', () => {
  // Registers R1 (source) and R2 (destination) unless the row says otherwise.
  const rows: [name: string, words: number[], clocks: number, accesses: number, regs?: Record<number, number>][] = [
    ['A', [0xA081], 14, 4], ['AB', [0xB081], 14, 4],
    ['ABS of a positive number', [0x0741], 12, 2, { 1: 5 }],
    ['ABS of a negative number', [0x0741], 14, 3, { 1: 0xFFFB }],
    ['AI', [0x0221, 1], 14, 4], ['ANDI', [0x0241, 1], 14, 4], ['ORI', [0x0261, 1], 14, 4],
    ['B', [0x0441], 8, 2], ['BL', [0x0681], 12, 3], ['BLWP', [0x0401], 26, 6],
    ['C', [0x8081], 14, 3], ['CB', [0x9081], 14, 3], ['CI', [0x0281, 1], 14, 3],
    ['CLR', [0x04C1], 10, 3], ['SETO', [0x0701], 10, 3],
    ['COC', [0x2081], 14, 3], ['CZC', [0x2481], 14, 3], ['XOR', [0x2881], 14, 4],
    ['INC', [0x0581], 10, 3], ['INCT', [0x05C1], 10, 3],
    ['DEC', [0x0601], 10, 3], ['DECT', [0x0641], 10, 3],
    ['INV', [0x0541], 10, 3], ['NEG', [0x0501], 12, 3], ['SWPB', [0x06C1], 10, 3],
    ['DIV that overflows', [0x3C81], 16, 3, { 1: 1, 2: 1 }],
    ['MPY', [0x3881], 52, 5],
    ['a jump taken', [0x1001], 10, 1], ['a jump not taken', [0x1301], 8, 1],
    ['LDCR of 16 bits', [0x3001], 52, 3], ['LDCR of 1 bit', [0x3041], 22, 3],
    ['LDCR of 8 bits', [0x3201], 36, 3], ['LDCR of 15 bits', [0x33C1], 50, 3],
    ['STCR of 16 bits', [0x3401], 60, 4], ['STCR of 1 bit', [0x3441], 42, 4],
    ['STCR of 7 bits', [0x35C1], 42, 4], ['STCR of 8 bits', [0x3601], 44, 4],
    ['STCR of 9 bits', [0x3641], 58, 4], ['STCR of 15 bits', [0x37C1], 58, 4],
    ['LI', [0x0201, 1], 12, 3], ['LIMI', [0x0300, 2], 16, 2], ['LWPI', [0x02E0, 0x3000], 10, 2],
    ['MOV', [0xC081], 14, 4], ['MOVB', [0xD081], 14, 4],
    ['S', [0x6081], 14, 4], ['SB', [0x7081], 14, 4],
    ['SOC', [0xE081], 14, 4], ['SOCB', [0xF081], 14, 4],
    ['SZC', [0x4081], 14, 4], ['SZCB', [0x5081], 14, 4],
    ['SBO', [0x1D00], 12, 2], ['SBZ', [0x1E00], 12, 2], ['TB', [0x1F00], 12, 2],
    ['a shift by 1', [0x0A11], 14, 3], ['a shift by 15', [0x0AF1], 42, 3],
    ['a shift by R0 = 0, meaning 16', [0x0A01], 52, 4, { 0: 0xFFF0 }],
    ['a shift by R0 = 3', [0x0A01], 26, 4, { 0: 3 }],
    ['STST', [0x02C1], 8, 2], ['STWP', [0x02A1], 8, 2],
    ['RTWP', [0x0380], 14, 4], ['XOP', [0x2C41], 36, 8],
    ['IDLE', [0x0340], 12, 1], ['RSET', [0x0360], 12, 1],
    ['CKON', [0x03A0], 12, 1], ['CKOF', [0x03C0], 12, 1], ['LREX', [0x03E0], 12, 1],
    ['undefined >0000', [0x0000], 6, 1], ['undefined >0320', [0x0320], 6, 1],
    ['undefined >0780', [0x0780], 6, 1], ['undefined >0C00', [0x0C00], 6, 1],
  ];
  for (const [name, words, clocks, accesses, regs] of rows) {
    it(`${name}: ${clocks} clocks, ${accesses} accesses`, () => {
      expect(cost(words, regs)).toEqual([clocks, accesses]);
    });
  }

  it('DIV takes 92 clocks at least and 124 at most, with 6 accesses', () => {
    expect(cost([0x3C81], { 1: 1, 2: 0, 3: 0 })).toEqual([92, 6]);
    expect(cost([0x3C81], { 1: 1, 2: 0, 3: 0xFFFF })).toEqual([124, 6]);
  });

  it('X costs 8 clocks and 2 accesses on top of its target less 4 and 1', () => {
    // X R1 with R1 = INC R2: 8 + 10 - 4, 2 + 3 - 1.
    expect(cost([0x0481], { 1: 0x0582 })).toEqual([14, 4]);
  });
});

describe('address modification (Tables A and B)', () => {
  const R = { 1: 0x3000, 2: 0x3100 };
  it.each([
    ['*R1', [0xC091], 18, 5], ['*R1+', [0xC0B1], 22, 6],
    ['@>3000', [0xC0A0, 0x3000], 22, 5], ['@>10(R1)', [0xC0A1, 0x10], 22, 6],
    ['*R1 to *R2', [0xC491], 22, 6], ['@ to @', [0xC820, 0x3000, 0x3100], 30, 6],
  ])('MOV %s', (_n, words, clocks, accesses) => {
    expect(cost(words, R)).toEqual([clocks, accesses]);
  });
  it('a byte auto-increment is 2 clocks quicker than a word one', () => {
    expect(cost([0xD0B1], R)).toEqual([20, 6]);
  });
  it('LDCR uses the byte table up to 8 bits and the word table above', () => {
    expect(cost([0x3231], R)).toEqual([36 + 6, 5]);
    expect(cost([0x3271], R)).toEqual([38 + 8, 5]);
  });
  it('wait states a hook adds are kept', () => {
    const m = machine([0xC081]);
    const read = m.cpu.readWord;
    m.cpu.readWord = a => { m.cpu.tStates += 4; return read(a); };
    m.cpu.step();
    expect(m.cpu.tStates).toBe(14 + 3 * 4);
  });
});

describe('the bus', () => {
  it('MOV reads its destination before writing it', () => {
    const m = machine([0xC820, 0x3000, 0x3100]);
    m.cpu.step();
    expect(m.log).toEqual(['r1000', 'r1002', 'r3000', 'r1004', 'r3100', 'w3100']);
  });
  it('CLR reads the word it is about to clear', () => {
    const m = machine([0x04D1], { 1: 0x3000 });
    m.cpu.step();
    expect(m.log).toEqual(['r1000', 'r2002', 'r3000', 'w3000']);
  });
  it('drops the low bit of a word address', () => {
    const m = machine([0xC0A0, 0x3001]);
    m.put(0x3000, 0xBEEF);
    m.cpu.step();
    expect(m.r(2)).toBe(0xBEEF);
  });
  it('wraps an indexed address at 64K', () => {
    const m = machine([0xC0A1, 0xFFFE], { 1: 0x3002 });
    m.put(0x3000, 0x1234);
    m.cpu.step();
    expect(m.r(2)).toBe(0x1234);
  });
});

describe('byte operations', () => {
  it('a register operand is its high byte, and the low byte survives', () => {
    const m = machine([0xD081], { 1: 0xAB12, 2: 0x3456 });
    m.cpu.step();
    expect(m.r(2)).toBe(0xAB56);
  });
  it('odd addresses are the low byte', () => {
    const m = machine([0xD820, 0x3001, 0x3101]);
    m.put(0x3000, 0x11C3); m.put(0x3100, 0x7788);
    m.cpu.step();
    expect(m.at(0x3100)).toBe(0x77C3);
  });
  it('auto-increment steps by one for a byte and two for a word', () => {
    const b = machine([0xD0B1], { 1: 0x3000 });
    b.cpu.step();
    expect(b.r(1)).toBe(0x3001);
    const w = machine([0xC0B1], { 1: 0x3000 });
    w.cpu.step();
    expect(w.r(1)).toBe(0x3002);
  });
  it('AB carries and overflows out of the byte, not the word', () => {
    const m = machine([0xB081], { 1: 0x80FF, 2: 0x80FF });
    m.cpu.step();
    expect(m.r(2)).toBe(0x00FF);
    expect(m.cpu.st & FLAGS).toBe(ST_EQ | ST_C | ST_OV);
  });
  it('sets parity from the result byte, and leaves it alone for words', () => {
    const m = machine([0xD081, 0xC0C1], { 1: 0x0100 });
    m.cpu.step();
    expect(m.cpu.st & ST_OP).toBe(ST_OP);
    m.put(WP + 2, 0x0300);
    m.cpu.step();
    expect(m.cpu.st & ST_OP).toBe(ST_OP);
  });
  it('CB takes parity from the source', () => {
    const m = machine([0x9081], { 1: 0x0300, 2: 0x0100 });
    m.cpu.step();
    expect(m.cpu.st & FLAGS).toBe(ST_LGT | ST_AGT);
  });
});

describe('arithmetic and status', () => {
  const run = (op: number, r1: number, r2 = 0): [number, number, number] => {
    const m = machine([op], { 1: r1, 2: r2 });
    m.cpu.step();
    return [m.r(1), m.r(2), m.cpu.st & FLAGS];
  };
  const A2 = 0xA081;
  it.each([
    ['7FFF + 1 overflows', A2, 1, 0x7FFF, 0x8000, ST_LGT | ST_OV],
    ['FFFF + 1 carries', A2, 1, 0xFFFF, 0, ST_EQ | ST_C],
    ['8000 + FFFF does both', A2, 0xFFFF, 0x8000, 0x7FFF, ST_LGT | ST_AGT | ST_C | ST_OV],
    ['5 - 5 sets carry: no borrow', 0x6081, 5, 5, 0, ST_EQ | ST_C],
    ['0 - 1 clears carry: borrow', 0x6081, 1, 0, 0xFFFF, ST_LGT],
    ['8000 - 1 overflows', 0x6081, 1, 0x8000, 0x7FFF, ST_LGT | ST_AGT | ST_C | ST_OV],
    ['SOC sets bits', 0xE081, 0x00F0, 0x0F00, 0x0FF0, ST_LGT | ST_AGT],
    ['SZC clears them', 0x4081, 0x00F0, 0x0FF0, 0x0F00, ST_LGT | ST_AGT],
    ['XOR', 0x2881, 0xFFFF, 0xFFFF, 0, ST_EQ],
  ])('%s', (_n, op, r1, r2, result, flags) => {
    const [, got, st] = run(op, r1, r2);
    expect([got, st]).toEqual([result, flags]);
  });
  it.each([
    ['NEG 0 sets carry', 0x0501, 0, 0, ST_EQ | ST_C],
    ['NEG 8000 overflows', 0x0501, 0x8000, 0x8000, ST_LGT | ST_OV],
    ['ABS compares the original', 0x0741, 0xFFFB, 5, ST_LGT],
    ['ABS 8000 overflows', 0x0741, 0x8000, 0x8000, ST_LGT | ST_OV],
    ['DEC 0 borrows', 0x0601, 0, 0xFFFF, ST_LGT],
    ['DEC 1 carries', 0x0601, 1, 0, ST_EQ | ST_C],
    ['DECT 8001 overflows', 0x0641, 0x8001, 0x7FFF, ST_LGT | ST_AGT | ST_C | ST_OV],
    ['INCT 7FFE overflows', 0x05C1, 0x7FFE, 0x8000, ST_LGT | ST_OV],
    ['INV', 0x0541, 0xFFFF, 0, ST_EQ],
  ])('%s', (_n, op, r1, result, flags) => {
    const [got, , st] = run(op, r1);
    expect([got, st]).toEqual([result, flags]);
  });
  it('C orders unsigned and signed separately', () => {
    // C source,destination: is the source greater?
    expect(run(0x8081, 0x8000, 1)[2]).toBe(ST_LGT);
    expect(run(0x8081, 1, 0x8000)[2]).toBe(ST_AGT);
  });
  it('CI compares the register with the immediate', () => {
    const m = machine([0x0281, 0xFFFF], { 1: 1 });
    m.cpu.step();
    expect(m.cpu.st & FLAGS).toBe(ST_AGT);
  });
  it('CLR, SETO and SWPB leave the status alone', () => {
    for (const op of [0x04C1, 0x0701, 0x06C1]) {
      const m = machine([op], { 1: 0x1234 });
      m.cpu.st = FLAGS;
      m.cpu.step();
      expect(m.cpu.st).toBe(FLAGS);
    }
  });
  it('COC wants every source bit set; CZC wants every one clear', () => {
    expect(run(0x2081, 0x0F00, 0x1F00)[2]).toBe(ST_EQ);
    expect(run(0x2081, 0x0F00, 0x0700)[2]).toBe(0);
    expect(run(0x2481, 0x0F00, 0xF0FF)[2]).toBe(ST_EQ);
    expect(run(0x2481, 0x0F00, 0x0100)[2]).toBe(0);
  });
  it('MPY gives 32 bits, high word first', () => {
    const m = machine([0x3881], { 1: 0xFFFF, 2: 0xFFFF });
    m.cpu.step();
    expect([m.r(2), m.r(3)]).toEqual([0xFFFE, 0x0001]);
  });
  it('DIV gives quotient then remainder, with a dividend above 2^31', () => {
    // FFFF * FFFF = FFFE0001, so FFFE0005 leaves 4.
    const m = machine([0x3C81], { 1: 0xFFFF, 2: 0xFFFE, 3: 0x0005 });
    m.cpu.step();
    expect([m.r(2), m.r(3), m.cpu.st & ST_OV]).toEqual([0xFFFF, 4, 0]);
  });
  it('DIV by zero overflows and changes nothing', () => {
    const m = machine([0x3C81], { 1: 0, 2: 0x12, 3: 0x34 });
    m.cpu.step();
    expect([m.r(2), m.r(3), m.cpu.st & ST_OV]).toEqual([0x12, 0x34, ST_OV]);
  });
});

describe('shifts', () => {
  it.each([
    ['SRA keeps the sign', 0x0811, 0x8001, 0xC000, ST_LGT | ST_C],
    ['SRL does not', 0x0911, 0x8001, 0x4000, ST_LGT | ST_AGT | ST_C],
    ['SRC rotates', 0x0B11, 0x0001, 0x8000, ST_LGT | ST_C],
    ['SLA overflows when the sign changes', 0x0A11, 0x4000, 0x8000, ST_LGT | ST_OV],
    // 4000 -> 8000 -> 0000: the sign changed on the way though it ends as it began.
    ['SLA remembers a change part way', 0x0A21, 0x4000, 0x0000, ST_EQ | ST_C | ST_OV],
  ])('%s', (_n, op, before, after, flags) => {
    const m = machine([op], { 1: before });
    m.cpu.step();
    expect([m.r(1), m.cpu.st & FLAGS]).toEqual([after, flags]);
  });
  it('a count of 0 with R0 bits 12-15 also 0 shifts by 16', () => {
    const m = machine([0x0901], { 0: 0x0120, 1: 0x8000 });
    m.cpu.step();
    expect([m.r(1), m.cpu.st & FLAGS]).toEqual([0, ST_EQ | ST_C]);
  });
});

describe('jumps', () => {
  const L = ST_LGT, G = ST_AGT, E = ST_EQ;
  it.each([
    ['JLT', 0x11, [0, L], [G, E, G | E]], ['JLE', 0x12, [0, E, L | E], [L]],
    ['JEQ', 0x13, [E], [0]], ['JHE', 0x14, [L, E], [0, G]], ['JGT', 0x15, [G], [0, L, E]],
    ['JNE', 0x16, [0], [E]], ['JNC', 0x17, [0], [ST_C]], ['JOC', 0x18, [ST_C], [0]],
    ['JNO', 0x19, [0], [ST_OV]], ['JL', 0x1A, [0, G], [L, E]], ['JH', 0x1B, [L], [E, 0, L | E]],
    ['JOP', 0x1C, [ST_OP], [0]],
  ])('%s', (_n, op, taken, not) => {
    const go = (st: number): number => {
      const m = machine([op << 8 | 4]);
      m.cpu.st = st;
      m.cpu.step();
      return m.cpu.pc;
    };
    expect(taken.map(go)).toEqual(taken.map(() => PC + 2 + 8));
    expect(not.map(go)).toEqual(not.map(() => PC + 2));
  });
  it('jumps back up to 128 words', () => {
    const m = machine([0x1080]);
    m.cpu.step();
    expect(m.cpu.pc).toBe(PC + 2 - 256);
  });
});

describe('CRU', () => {
  it('SBO, SBZ and TB address R12 bits 3-14 plus a signed displacement', () => {
    const m = machine([0x1DFF, 0x1E02, 0x1F02], { 12: 0xE021 }); // the top three bits and the last are ignored
    m.cru[0x012] = 1;
    m.cpu.step();
    expect(m.cru[0x00F]).toBe(1);
    m.cpu.step();
    expect(m.cru[0x012]).toBe(0);
    m.cpu.st = ST_EQ;
    m.cpu.step();
    expect(m.cpu.st & ST_EQ).toBe(0);
  });
  it('LDCR sends the least significant bit first, from the high byte up to 8 bits', () => {
    const m = machine([0x3101], { 1: 0x05FF, 12: 0x0020 }); // 4 bits
    m.cpu.step();
    expect([...m.cru.slice(0x10, 0x15)]).toEqual([1, 0, 1, 0, 0]);
    expect(m.cpu.st & FLAGS).toBe(ST_LGT | ST_AGT);
  });
  it('LDCR of 9 bits takes the whole word', () => {
    const m = machine([0x3241], { 1: 0x0101 });
    m.cpu.step();
    expect([...m.cru.slice(0, 10)]).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 1, 0]);
  });
  it('STCR of 8 bits or fewer fills one byte with leading zeros', () => {
    const m = machine([0x34C1], { 1: 0xFFAA }); // 3 bits
    m.cru.set([1, 1, 0, 1]);
    m.cpu.step();
    expect(m.r(1)).toBe(0x03AA);
  });
  it('STCR of 16 bits fills the word', () => {
    const m = machine([0x3401]);
    m.cru[0] = 1; m.cru[15] = 1;
    m.cpu.step();
    expect(m.r(1)).toBe(0x8001);
  });
});

describe('subroutines and contexts', () => {
  it('BL *R11 jumps to the old R11 and stores the new return address there', () => {
    const m = machine([0x069B], { 11: 0x3000 });
    m.cpu.step();
    expect([m.cpu.pc, m.r(11)]).toEqual([0x3000, PC + 2]);
  });
  it('BLWP saves WP, PC and ST in the new workspace, and RTWP restores them', () => {
    const m = machine([0x0420, 0x3000]);
    m.put(0x3000, 0x4000); m.put(0x3002, 0x5000); m.put(0x5000, 0x0380);
    m.cpu.st = ST_C | 2;
    m.cpu.step();
    expect([m.cpu.wp, m.cpu.pc, m.cpu.contextDepth]).toEqual([0x4000, 0x5000, 1]);
    expect([m.at(0x401A), m.at(0x401C), m.at(0x401E)]).toEqual([WP, PC + 4, ST_C | 2]);
    m.cpu.st = 0;
    m.cpu.step();
    expect([m.cpu.wp, m.cpu.pc, m.cpu.st, m.cpu.contextDepth]).toEqual([WP, PC + 4, ST_C | 2, 0]);
  });
  it('XOP puts the operand address in R11 and sets the X bit after saving ST', () => {
    const m = machine([0x2C60, 0x3456]); // XOP @>3456,1
    m.put(0x44, 0x4000); m.put(0x46, 0x5000);
    m.cpu.step();
    expect([m.cpu.wp, m.cpu.pc, m.at(0x4016), m.at(0x401E), m.cpu.st]).toEqual([0x4000, 0x5000, 0x3456, 0, ST_X]);
  });
  it('X takes its target\'s immediate word from after the X', () => {
    const m = machine([0x0481, 0xCAFE], { 1: 0x0202 }); // R1 = LI R2
    m.cpu.step();
    expect([m.r(2), m.cpu.pc]).toEqual([0xCAFE, PC + 4]);
  });
  it('an X that executes itself ends', () => {
    const m = machine([0x0481], { 1: 0x0481 });
    m.cpu.step();
    expect(m.cpu.pc).toBe(PC + 2);
  });
});

describe('interrupts', () => {
  const armed = (mask: number, words = [0x1000, 0x1000]) => {
    const m = machine(words);
    m.put(0x04, 0x4000); m.put(0x06, 0x5000);
    m.put(0x5000, 0x1000);
    m.cpu.st = ST_C | mask;
    m.cpu.setInterrupt(1);
    return m;
  };
  it('are taken when the level is no greater than the mask', () => {
    const m = armed(1);
    m.cpu.step();
    expect([m.cpu.wp, m.cpu.pc, m.cpu.tStates, m.log.length]).toEqual([0x4000, 0x5000, 22, 5]);
    expect([m.at(0x401C), m.at(0x401E)]).toEqual([PC, ST_C | 1]);
    expect(m.cpu.st).toBe(ST_C); // the mask drops to the level less one
  });
  it('wait while the mask is lower', () => {
    const m = armed(0);
    m.cpu.step();
    expect(m.cpu.pc).toBe(PC + 2);
  });
  it('let the first instruction of a handler run', () => {
    const m = armed(15);
    m.cpu.step();
    m.cpu.st |= 15;
    expect(m.cpu.interruptPending()).toBe(false);
    m.cpu.step();
    expect(m.cpu.pc).toBe(0x5002);
    expect(m.cpu.interruptPending()).toBe(true);
  });
  it('are not looked at straight after a BLWP', () => {
    const m = armed(0, [0x0420, 0x3000]);
    m.put(0x3000, 0x4100); m.put(0x3002, 0x5000);
    m.cpu.st = 0;
    m.cpu.step();
    m.cpu.st = 2;
    m.cpu.step();
    expect(m.cpu.pc).toBe(0x5002);
    m.cpu.step();
    expect(m.cpu.contextDepth).toBe(2);
  });
  it('LOAD ignores the mask, uses >FFFC and clears it', () => {
    const m = armed(0);
    const levels: number[] = [];
    m.cpu.onInterrupt = l => levels.push(l);
    m.put(0xFFFC, 0x4200); m.put(0xFFFE, 0x5100);
    m.cpu.st = ST_EQ;
    m.cpu.load();
    m.cpu.step();
    expect([m.cpu.wp, m.cpu.pc, m.cpu.st]).toEqual([0x4200, 0x5100, ST_EQ]);
    expect(levels).toEqual([-1]);
  });
  it('end an IDLE', () => {
    const m = armed(1, [0x0340]);
    m.cpu.setInterrupt(-1);
    const codes: number[] = [];
    m.cpu.onExternal = c => codes.push(c);
    m.cpu.step(); m.cpu.step(); m.cpu.step();
    expect([m.cpu.idle, m.cpu.pc, codes]).toEqual([true, PC + 2, [External.Idle]]);
    m.cpu.setInterrupt(1);
    m.cpu.step();
    expect([m.cpu.idle, m.at(0x401C)]).toEqual([false, PC + 2]);
  });
});

describe('reset and state', () => {
  it('loads WP and PC from address 0 and masks interrupts', () => {
    const m = machine([]);
    m.put(0, 0x83E0); m.put(2, 0x0024);
    m.cpu.st = 0xFFFF;
    m.cpu.reset();
    expect([m.cpu.wp, m.cpu.pc, m.cpu.st, m.cpu.tStates]).toEqual([0x83E0, 0x0024, 0, 0]);
  });
  it('LIMI and RSET change only the mask', () => {
    const m = machine([0x0300, 0xFFF2, 0x0360]);
    m.cpu.st = ST_C;
    m.cpu.step();
    expect(m.cpu.st).toBe(ST_C | 2);
    m.cpu.step();
    expect(m.cpu.st).toBe(ST_C);
  });
  it('a saved CPU carries on where it was, protected first instruction included', () => {
    const m = machine([0x0420, 0x3000]);
    m.put(0x3000, 0x4000); m.put(0x3002, 0x5000);
    m.cpu.step();
    m.cpu.st = 15;
    m.cpu.setInterrupt(1);
    const w = new StateWriter();
    m.cpu.saveState(w);
    const back = new TMS9900();
    back.loadState(new StateReader(w.finish()));
    expect([back.pc, back.wp, back.st, back.tStates, back.interruptLevel]).toEqual([0x5000, 0x4000, 15, 34, 1]); // BLWP 26 + symbolic 8
    expect(back.interruptPending()).toBe(false);
  });
});
