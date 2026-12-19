/**
 * MC6809 core, against the Motorola MC6809 datasheet (instruction cycle
 * counts, the indexed-mode post-byte table, the stacking order, interrupt
 * timing) and hoglet67's 6809Decoder wiki for the behaviour the datasheet
 * leaves undefined. Every expected value is worked out by hand from those
 * sources; none comes from running the core.
 */
import { describe, it, expect } from 'vitest';
import {
  MC6809, M6809State, CC_C, CC_V, CC_Z, CC_N, CC_I, CC_H, CC_F, CC_E,
} from '@/cores/mc6809.ts';

interface Access { addr: number; t: number; write: boolean; val: number }

/** A 64K RAM machine with the program at $1000 and the reset vector on it. */
function boot(program: number[], at = 0x1000) {
  const mem = new Uint8Array(0x10000);
  mem[0xFFFE] = at >> 8;
  mem[0xFFFF] = at & 0xFF;
  mem.set(program, at);
  const cpu = new MC6809();
  const log: Access[] = [];
  cpu.read = (addr) => { log.push({ addr, t: cpu.tStates, write: false, val: mem[addr] }); return mem[addr]; };
  cpu.write = (addr, val) => { log.push({ addr, t: cpu.tStates, write: true, val }); mem[addr] = val; };
  cpu.reset();
  log.length = 0;
  return { cpu, mem, log };
}

/** Cycles one `step()` takes. */
function stepCycles(cpu: MC6809): number {
  const t = cpu.tStates;
  cpu.step();
  return cpu.tStates - t;
}

/** Run one instruction from a fresh boot and return its cycle count. */
function cyclesOf(program: number[], setup?: (cpu: MC6809, mem: Uint8Array) => void): number {
  const { cpu, mem } = boot(program);
  cpu.x = 0x2000; cpu.y = 0x3000; cpu.u = 0x4000; cpu.s = 0x5000;
  setup?.(cpu, mem);
  return stepCycles(cpu);
}

describe('MC6809 reset', () => {
  it('masks FIRQ and IRQ, clears DP and fetches the reset vector', () => {
    const { cpu } = boot([0x12], 0x1234);
    expect(cpu.pc).toBe(0x1234);
    expect(cpu.cc & (CC_I | CC_F)).toBe(CC_I | CC_F);
    expect(cpu.dp).toBe(0);
  });
});

describe('MC6809 cycle counts (datasheet)', () => {
  const cases: [string, number[], number, ((cpu: MC6809, mem: Uint8Array) => void)?][] = [
    // Inherent
    ['NOP', [0x12], 2],
    ['NEGA', [0x40], 2],
    ['SEX', [0x1D], 2],
    ['DAA', [0x19], 2],
    ['ABX', [0x3A], 3],
    ['MUL', [0x3D], 11],
    ['TFR', [0x1F, 0x89], 6],
    ['EXG', [0x1E, 0x89], 8],
    ['ORCC', [0x1A, 0x00], 3],
    ['ANDCC', [0x1C, 0xFF], 3],
    ['RTS', [0x39], 5],
    ['SWI', [0x3F], 19],
    ['SWI2', [0x10, 0x3F], 20],
    ['SWI3', [0x11, 0x3F], 20],
    // 8-bit accumulator, each mode
    ['LDA #', [0x86, 0x12], 2],
    ['LDA <dir', [0x96, 0x20], 4],
    ['LDA ext', [0xB6, 0x20, 0x00], 5],
    ['STA <dir', [0x97, 0x20], 4],
    ['STA ext', [0xB7, 0x20, 0x00], 5],
    ['ADDB #', [0xCB, 0x01], 2],
    // Indexed post-bytes, LDA base 4 + the table's extra cycles
    ['LDA ,X (+0)', [0xA6, 0x84], 4],
    ['LDA 5,X 5-bit (+1)', [0xA6, 0x05], 5],
    ['LDA n8,X (+1)', [0xA6, 0x88, 0x7F], 5],
    ['LDA n16,X (+4)', [0xA6, 0x89, 0x12, 0x34], 8],
    ['LDA A,X (+1)', [0xA6, 0x86], 5],
    ['LDA B,X (+1)', [0xA6, 0x85], 5],
    ['LDA D,X (+4)', [0xA6, 0x8B], 8],
    ['LDA ,X+ (+2)', [0xA6, 0x80], 6],
    ['LDA ,X++ (+3)', [0xA6, 0x81], 7],
    ['LDA ,-X (+2)', [0xA6, 0x82], 6],
    ['LDA ,--X (+3)', [0xA6, 0x83], 7],
    ['LDA n8,PCR (+1)', [0xA6, 0x8C, 0x00], 5],
    ['LDA n16,PCR (+5)', [0xA6, 0x8D, 0x00, 0x00], 9],
    ['LDA [,X] (+3)', [0xA6, 0x94], 7],
    ['LDA [n8,X] (+4)', [0xA6, 0x98, 0x00], 8],
    ['LDA [n16,X] (+7)', [0xA6, 0x99, 0x00, 0x00], 11],
    ['LDA [A,X] (+4)', [0xA6, 0x96], 8],
    ['LDA [D,X] (+7)', [0xA6, 0x9B], 11],
    ['LDA [,X++] (+6)', [0xA6, 0x91], 10],
    ['LDA [,--X] (+6)', [0xA6, 0x93], 10],
    ['LDA [n8,PCR] (+4)', [0xA6, 0x9C, 0x00], 8],
    ['LDA [n16,PCR] (+8)', [0xA6, 0x9D, 0x00, 0x00], 12],
    ['LDA [n16] (+5)', [0xA6, 0x9F, 0x20, 0x00], 9],
    // 16-bit
    ['LDD #', [0xCC, 0x12, 0x34], 3],
    ['LDX #', [0x8E, 0x12, 0x34], 3],
    ['LDX <dir', [0x9E, 0x20], 5],
    ['LDX ext', [0xBE, 0x20, 0x00], 6],
    ['LDX ,X', [0xAE, 0x84], 5],
    ['STX <dir', [0x9F, 0x20], 5],
    ['STD ext', [0xFD, 0x20, 0x00], 6],
    ['SUBD #', [0x83, 0x00, 0x01], 4],
    ['SUBD <dir', [0x93, 0x20], 6],
    ['ADDD ext', [0xF3, 0x20, 0x00], 7],
    ['CMPX ,X', [0xAC, 0x84], 6],
    ['LDY #', [0x10, 0x8E, 0x12, 0x34], 4],
    ['LDY ext', [0x10, 0xBE, 0x20, 0x00], 7],
    ['STY <dir', [0x10, 0x9F, 0x20], 6],
    ['LDS #', [0x10, 0xCE, 0x12, 0x34], 4],
    ['LDS ext', [0x10, 0xFE, 0x20, 0x00], 7],
    ['CMPD #', [0x10, 0x83, 0x00, 0x00], 5],
    ['CMPD <dir', [0x10, 0x93, 0x20], 7],
    ['CMPY ext', [0x10, 0xBC, 0x20, 0x00], 8],
    ['CMPU #', [0x11, 0x83, 0x00, 0x00], 5],
    ['CMPS ,X', [0x11, 0xAC, 0x84], 7],
    // Read-modify-write
    ['NEG <dir', [0x00, 0x20], 6],
    ['INC ext', [0x7C, 0x20, 0x00], 7],
    ['CLR ,X', [0x6F, 0x84], 6],
    ['TST <dir', [0x0D, 0x20], 6],
    ['TST ext', [0x7D, 0x20, 0x00], 7],
    // Jumps, branches, subroutines
    ['JMP <dir', [0x0E, 0x20], 3],
    ['JMP ext', [0x7E, 0x20, 0x00], 4],
    ['JMP ,X', [0x6E, 0x84], 3],
    ['BRA', [0x20, 0x00], 3],
    ['BEQ not taken', [0x27, 0x10], 3, cpu => { cpu.cc &= ~CC_Z; }],
    ['BEQ taken', [0x27, 0x10], 3, cpu => { cpu.cc |= CC_Z; }],
    ['LBRA', [0x16, 0x00, 0x10], 5],
    ['LBEQ not taken', [0x10, 0x27, 0x00, 0x10], 5, cpu => { cpu.cc &= ~CC_Z; }],
    ['LBEQ taken', [0x10, 0x27, 0x00, 0x10], 6, cpu => { cpu.cc |= CC_Z; }],
    ['BSR', [0x8D, 0x10], 7],
    ['LBSR', [0x17, 0x00, 0x10], 9],
    ['JSR <dir', [0x9D, 0x20], 7],
    ['JSR ext', [0xBD, 0x20, 0x00], 8],
    ['JSR ,X', [0xAD, 0x84], 7],
    ['LEAX ,X', [0x30, 0x84], 4],
    ['LEAX 1,X', [0x30, 0x01], 5],
    ['LEAS n16,S', [0x32, 0xE9, 0x00, 0x10], 8],
    // Stack: 5 + one per byte
    ['PSHS A,B,X', [0x34, 0x16], 9],
    ['PSHS all', [0x34, 0xFF], 17],
    ['PULS all', [0x35, 0xFF], 17],
    ['PSHU CC', [0x36, 0x01], 6],
    ['PULU A', [0x37, 0x02], 6],
    ['RTI (E=0)', [0x3B], 6, (_cpu, mem) => { mem[0x5000] = 0x00; }],
    ['RTI (E=1)', [0x3B], 15, (_cpu, mem) => { mem[0x5000] = CC_E; }],
  ];
  it.each(cases)('%s takes %#s', (_name, program, expected, setup) => {
    expect(cyclesOf(program, setup)).toBe(expected);
  });
});

describe('MC6809 bus timing', () => {
  it('reads LDA extended\'s operand in its last cycle, after one dead cycle', () => {
    const { cpu, log } = boot([0xB6, 0x20, 0x00]);
    cpu.step();
    expect(log.map(a => a.addr)).toEqual([0x1000, 0x1001, 0x1002, 0xFFFF, 0x2000]);
    expect(log.map(a => a.t)).toEqual([0, 1, 2, 3, 4]);
  });

  it('writes STA direct\'s operand in its last cycle', () => {
    const { cpu, log } = boot([0x97, 0x40]);
    cpu.dp = 0xD0;
    cpu.step();
    const last = log[log.length - 1];
    expect(last).toEqual({ addr: 0xD040, t: 3, write: true, val: 0 });
  });

  it('reads, then writes a read-modify-write operand two cycles apart', () => {
    const { cpu, log, mem } = boot([0x7C, 0x20, 0x00]); // INC $2000
    mem[0x2000] = 0x41;
    cpu.step();
    const touches = log.filter(a => a.addr === 0x2000);
    expect(touches).toEqual([
      { addr: 0x2000, t: 4, write: false, val: 0x41 },
      { addr: 0x2000, t: 6, write: true, val: 0x42 },
    ]);
  });

  it('LDA ,X: its one idle cycle reads the next byte, then the operand', () => {
    // Measured through a Vectrex's open bus: LDA ,X of an undriven address
    // returns the opcode that follows it.
    const { cpu, log } = boot([0xA6, 0x84]);
    cpu.x = 0x2000;
    cpu.step();
    expect(log.map(a => a.addr)).toEqual([0x1000, 0x1001, 0x1002, 0x2000]);
  });

  it('LDA 1,X: the next byte, then a dead $FFFF cycle, then the operand', () => {
    // Measured the same way: LDD 1,X of an undriven address returns $FFFF's byte.
    const { cpu, log } = boot([0xA6, 0x01]);
    cpu.x = 0x2000;
    cpu.step();
    expect(log.map(a => a.addr)).toEqual([0x1000, 0x1001, 0x1002, 0xFFFF, 0x2001]);
  });

  it('LDB ,X+: the next byte, two dead cycles, then the operand', () => {
    const { cpu, log } = boot([0xE6, 0x80]);
    cpu.x = 0x2000;
    cpu.step();
    expect(log.map(a => a.addr)).toEqual([0x1000, 0x1001, 0x1002, 0xFFFF, 0xFFFF, 0x2000]);
  });

  it('reads the byte after an inherent opcode in its second cycle', () => {
    const { cpu, log } = boot([0x12, 0x99]);
    cpu.step();
    expect(log.map(a => a.addr)).toEqual([0x1000, 0x1001]);
    expect(cpu.pc).toBe(0x1001);
  });
});

describe('MC6809 8-bit arithmetic flags', () => {
  function alu(program: number[], a: number, cc = 0) {
    const { cpu } = boot(program);
    cpu.a = a; cpu.cc = cc;
    cpu.step();
    return cpu;
  }

  it('ADDA: $7F+$01 overflows into N with a half carry', () => {
    const c = alu([0x8B, 0x01], 0x7F);
    expect(c.a).toBe(0x80);
    expect(c.cc & (CC_N | CC_V | CC_H | CC_Z | CC_C)).toBe(CC_N | CC_V | CC_H);
  });

  it('ADDA: $FF+$01 carries out to zero', () => {
    const c = alu([0x8B, 0x01], 0xFF);
    expect(c.a).toBe(0);
    expect(c.cc & (CC_N | CC_V | CC_Z | CC_C)).toBe(CC_Z | CC_C);
  });

  it('ADCA adds the carry in', () => {
    expect(alu([0x89, 0x01], 0x10, CC_C).a).toBe(0x12);
  });

  it('SUBA: $80-$01 overflows; $00-$01 borrows', () => {
    const c1 = alu([0x80, 0x01], 0x80);
    expect(c1.a).toBe(0x7F);
    expect(c1.cc & (CC_N | CC_V | CC_C)).toBe(CC_V);
    const c2 = alu([0x80, 0x01], 0x00);
    expect(c2.a).toBe(0xFF);
    expect(c2.cc & (CC_N | CC_V | CC_C)).toBe(CC_N | CC_C);
  });

  it('SUBA, CMPA, NEGA, ASLA and ASRA leave H as it was (hoglet67)', () => {
    for (const program of [[0x80, 0x01], [0x81, 0x01], [0x40], [0x48], [0x47]]) {
      expect(alu(program, 0x10, CC_H).cc & CC_H).toBe(CC_H);
      expect(alu(program, 0x10, 0).cc & CC_H).toBe(0);
    }
  });

  it('SBCA subtracts the borrow; CMPA leaves A alone', () => {
    expect(alu([0x82, 0x05], 0x10, CC_C).a).toBe(0x0A);
    const c = alu([0x81, 0x10], 0x10);
    expect(c.a).toBe(0x10);
    expect(c.cc & CC_Z).toBe(CC_Z);
  });

  it('NEGA: $80 stays $80 with V; $00 clears C; $01 sets C', () => {
    const c1 = alu([0x40], 0x80);
    expect(c1.a).toBe(0x80);
    expect(c1.cc & (CC_N | CC_V | CC_C)).toBe(CC_N | CC_V | CC_C);
    const c2 = alu([0x40], 0x00);
    expect(c2.cc & (CC_Z | CC_V | CC_C)).toBe(CC_Z);
    const c3 = alu([0x40], 0x01);
    expect(c3.a).toBe(0xFF);
    expect(c3.cc & CC_C).toBe(CC_C);
  });

  it('COMA sets C and clears V', () => {
    const c = alu([0x43], 0x00, CC_V);
    expect(c.a).toBe(0xFF);
    expect(c.cc & (CC_N | CC_V | CC_C)).toBe(CC_N | CC_C);
  });

  it('LSRA shifts bit 0 into C, clears N and leaves V', () => {
    const c = alu([0x44], 0x01, CC_V | CC_N);
    expect(c.a).toBe(0);
    expect(c.cc & (CC_N | CC_Z | CC_V | CC_C)).toBe(CC_Z | CC_V | CC_C);
  });

  it('ASRA keeps bit 7', () => {
    const c = alu([0x47], 0x81);
    expect(c.a).toBe(0xC0);
    expect(c.cc & (CC_N | CC_C)).toBe(CC_N | CC_C);
  });

  it('ASLA: V is bit 7 xor bit 6 of the operand', () => {
    const c1 = alu([0x48], 0x40);
    expect(c1.a).toBe(0x80);
    expect(c1.cc & (CC_V | CC_C | CC_N)).toBe(CC_V | CC_N);
    const c2 = alu([0x48], 0xC0);
    expect(c2.a).toBe(0x80);
    expect(c2.cc & (CC_V | CC_C)).toBe(CC_C);
  });

  it('ROLA and RORA rotate through C', () => {
    const l = alu([0x49], 0x80, CC_C);
    expect(l.a).toBe(0x01);
    expect(l.cc & (CC_C | CC_V)).toBe(CC_C | CC_V);
    const r = alu([0x46], 0x01, CC_C);
    expect(r.a).toBe(0x80);
    expect(r.cc & (CC_C | CC_N)).toBe(CC_C | CC_N);
  });

  it('DECA: V only from $80; C untouched', () => {
    const c1 = alu([0x4A], 0x80);
    expect(c1.a).toBe(0x7F);
    expect(c1.cc & CC_V).toBe(CC_V);
    const c2 = alu([0x4A], 0x00, CC_C);
    expect(c2.a).toBe(0xFF);
    expect(c2.cc & (CC_V | CC_C | CC_N)).toBe(CC_C | CC_N);
  });

  it('INCA: V only from $7F; C untouched', () => {
    const c1 = alu([0x4C], 0x7F);
    expect(c1.cc & (CC_V | CC_N)).toBe(CC_V | CC_N);
    const c2 = alu([0x4C], 0xFF, CC_C);
    expect(c2.a).toBe(0);
    expect(c2.cc & (CC_Z | CC_C | CC_V)).toBe(CC_Z | CC_C);
  });

  it('TSTA clears V; CLRA clears C and sets Z', () => {
    expect(alu([0x4D], 0x80, CC_V).cc & (CC_V | CC_N)).toBe(CC_N);
    const c = alu([0x4F], 0x55, CC_C | CC_N | CC_V);
    expect(c.a).toBe(0);
    expect(c.cc & (CC_Z | CC_C | CC_N | CC_V)).toBe(CC_Z);
  });

  it('AND/OR/EOR/BIT clear V; BIT leaves A alone', () => {
    expect(alu([0x84, 0x0F], 0xF0, CC_V).cc & (CC_V | CC_Z)).toBe(CC_Z);
    const bit = alu([0x85, 0x80], 0x80, CC_V);
    expect(bit.a).toBe(0x80);
    expect(bit.cc & (CC_N | CC_V)).toBe(CC_N);
  });

  it('DAA after $09+$09 corrects $12 to $18 (half carry)', () => {
    const { cpu } = boot([0x86, 0x09, 0x8B, 0x09, 0x19]);
    cpu.step(); cpu.step(); cpu.step();
    expect(cpu.a).toBe(0x18);
    expect(cpu.cc & CC_C).toBe(0);
  });

  it('DAA after $99+$01 gives $00 with C, and V = C xor bit 7 (hoglet67)', () => {
    const { cpu } = boot([0x86, 0x99, 0x8B, 0x01, 0x19]);
    cpu.step(); cpu.step(); cpu.step();
    expect(cpu.a).toBe(0x00);
    expect(cpu.cc & (CC_C | CC_Z | CC_V)).toBe(CC_C | CC_Z | CC_V);
  });

  it('MUL: C is bit 7 of the product, Z the whole of D', () => {
    const { cpu } = boot([0x3D, 0x3D, 0x3D]);
    cpu.a = 0x0F; cpu.b = 0x0F; cpu.step();
    expect(cpu.d).toBe(0x00E1);
    expect(cpu.cc & (CC_C | CC_Z)).toBe(CC_C);
    cpu.a = 0x80; cpu.b = 0x02; cpu.step();
    expect(cpu.d).toBe(0x0100);
    expect(cpu.cc & (CC_C | CC_Z)).toBe(0);
    cpu.a = 0x00; cpu.b = 0x55; cpu.step();
    expect(cpu.cc & CC_Z).toBe(CC_Z);
  });

  it('SEX extends B into A and leaves V alone (hoglet67)', () => {
    const { cpu } = boot([0x1D]);
    cpu.b = 0x80; cpu.a = 0x12; cpu.cc = CC_V;
    cpu.step();
    expect(cpu.d).toBe(0xFF80);
    expect(cpu.cc & (CC_N | CC_V | CC_Z)).toBe(CC_N | CC_V);
  });
});

describe('MC6809 16-bit operations', () => {
  it('ADDD $7FFF+1 overflows; SUBD $0000-1 borrows', () => {
    const { cpu } = boot([0xC3, 0x00, 0x01, 0x83, 0x00, 0x01]);
    cpu.d = 0x7FFF; cpu.step();
    expect(cpu.d).toBe(0x8000);
    expect(cpu.cc & (CC_N | CC_V | CC_C)).toBe(CC_N | CC_V);
    cpu.d = 0x0000; cpu.step();
    expect(cpu.d).toBe(0xFFFF);
    expect(cpu.cc & (CC_N | CC_C | CC_V)).toBe(CC_N | CC_C);
  });

  it('CMPX compares without changing X', () => {
    const { cpu } = boot([0x8C, 0x12, 0x34]);
    cpu.x = 0x1234; cpu.step();
    expect(cpu.x).toBe(0x1234);
    expect(cpu.cc & CC_Z).toBe(CC_Z);
  });

  it('LDD and STD are big-endian and clear V', () => {
    const { cpu, mem } = boot([0xCC, 0xBE, 0xEF, 0xFD, 0x20, 0x00]);
    cpu.cc = CC_V;
    cpu.step();
    expect(cpu.a).toBe(0xBE);
    expect(cpu.b).toBe(0xEF);
    cpu.step();
    expect([mem[0x2000], mem[0x2001]]).toEqual([0xBE, 0xEF]);
    expect(cpu.cc & (CC_V | CC_N)).toBe(CC_N);
  });

  it('LEAX sets Z from the result; LEAS and LEAU touch no flag', () => {
    // $1F: -1,X; $7F: -1,S; $5F: -1,U (5-bit offsets).
    const { cpu } = boot([0x30, 0x1F, 0x32, 0x7F, 0x33, 0x5F]);
    cpu.x = 0x0001; cpu.cc = 0;
    cpu.step(); // LEAX -1,X
    expect(cpu.x).toBe(0);
    expect(cpu.cc).toBe(CC_Z);
    cpu.s = 0x0001; cpu.cc = 0;
    cpu.step(); // LEAS -1,S → 0, Z stays clear
    expect(cpu.s).toBe(0);
    expect(cpu.cc).toBe(0);
    cpu.u = 0x0001; cpu.cc = CC_Z;
    cpu.step(); // LEAU -1,U → 0, Z stays as it was
    expect(cpu.u).toBe(0);
    expect(cpu.cc).toBe(CC_Z);
  });

  it('ABX adds B unsigned', () => {
    const { cpu } = boot([0x3A]);
    cpu.x = 0x00FF; cpu.b = 0xFF; cpu.step();
    expect(cpu.x).toBe(0x01FE);
  });

  it('TFR and EXG move registers of the same size', () => {
    const { cpu } = boot([0x1F, 0x12, 0x1E, 0x89, 0x1E, 0x01]);
    cpu.x = 0x1234; cpu.step(); // TFR X,Y
    expect(cpu.y).toBe(0x1234);
    cpu.a = 0x11; cpu.b = 0x22; cpu.step(); // EXG A,B
    expect([cpu.a, cpu.b]).toEqual([0x22, 0x11]);
    cpu.x = 0xABCD; cpu.step(); // EXG D,X
    expect(cpu.d).toBe(0xABCD);
    expect(cpu.x).toBe(0x2211);
  });
});

describe('MC6809 indexed addressing', () => {
  function ld(post: number[], setup: (cpu: MC6809, mem: Uint8Array) => void) {
    const { cpu, mem } = boot([0xA6, ...post]);
    setup(cpu, mem);
    cpu.step();
    return cpu;
  }

  it('5-bit offset is signed', () => {
    const c = ld([0x1F], (cpu, mem) => { cpu.x = 0x2000; mem[0x1FFF] = 0x5A; });
    expect(c.a).toBe(0x5A);
  });

  it('A,R and B,R add the accumulator signed', () => {
    expect(ld([0x86], (cpu, mem) => { cpu.x = 0x2000; cpu.a = 0xFF; mem[0x1FFF] = 0x11; }).a).toBe(0x11);
    expect(ld([0xA5], (cpu, mem) => { cpu.y = 0x2000; cpu.b = 0x10; mem[0x2010] = 0x22; }).a).toBe(0x22);
  });

  it('D,R adds D and wraps at 64K', () => {
    expect(ld([0x8B], (cpu, mem) => { cpu.x = 0xF000; cpu.d = 0x2000; mem[0x1000 + 0] = 0xA6; }).a).toBe(0xA6);
  });

  it(',R+ and ,R++ use R then increment; ,-R and ,--R decrement first', () => {
    const c1 = ld([0x80], (cpu, mem) => { cpu.x = 0x2000; mem[0x2000] = 1; });
    expect([c1.a, c1.x]).toEqual([1, 0x2001]);
    const c2 = ld([0xA1], (cpu, mem) => { cpu.y = 0x2000; mem[0x2000] = 2; });
    expect([c2.a, c2.y]).toEqual([2, 0x2002]);
    const c3 = ld([0xC2], (cpu, mem) => { cpu.u = 0x2000; mem[0x1FFF] = 3; });
    expect([c3.a, c3.u]).toEqual([3, 0x1FFF]);
    const c4 = ld([0xE3], (cpu, mem) => { cpu.s = 0x2000; mem[0x1FFE] = 4; });
    expect([c4.a, c4.s]).toEqual([4, 0x1FFE]);
  });

  it('n8,PCR and n16,PCR are relative to the address after the instruction', () => {
    expect(ld([0x8C, 0x10], (_cpu, mem) => { mem[0x1013] = 0x77; }).a).toBe(0x77);
    expect(ld([0x8D, 0xFF, 0xFC], (_cpu, mem) => { mem[0x1000] = 0xA6; }).a).toBe(0xA6); // $1004-4
  });

  it('indirect modes read a big-endian pointer', () => {
    expect(ld([0x94], (cpu, mem) => { cpu.x = 0x2000; mem[0x2000] = 0x30; mem[0x2001] = 0x00; mem[0x3000] = 0x99; }).a).toBe(0x99);
    expect(ld([0x9F, 0x20, 0x00], (_cpu, mem) => { mem[0x2000] = 0x30; mem[0x2001] = 0x01; mem[0x3001] = 0x98; }).a).toBe(0x98);
  });
});

describe('MC6809 stack', () => {
  it('PSHS all lays CC at S and PC at the top, big-endian', () => {
    const { cpu, mem } = boot([0x34, 0xFF]);
    cpu.s = 0x1000; cpu.cc = 0x01; cpu.a = 0x02; cpu.b = 0x03; cpu.dp = 0x04;
    cpu.x = 0x0506; cpu.y = 0x0708; cpu.u = 0x090A;
    cpu.step();
    expect(cpu.s).toBe(0x0FF4);
    expect(Array.from(mem.slice(0x0FF4, 0x1000))).toEqual([
      0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0A, 0x10, 0x02,
    ]);
  });

  it('PULS restores what PSHS pushed', () => {
    const { cpu } = boot([0x34, 0x7F, 0x35, 0x7F]);
    cpu.s = 0x1800; cpu.cc = 0x2A; cpu.a = 1; cpu.b = 2; cpu.dp = 3; cpu.x = 0x4444; cpu.y = 0x5555; cpu.u = 0x6666;
    cpu.step();
    cpu.cc = 0; cpu.a = cpu.b = cpu.dp = 0; cpu.x = cpu.y = cpu.u = 0;
    cpu.step();
    expect([cpu.cc, cpu.a, cpu.b, cpu.dp, cpu.x, cpu.y, cpu.u, cpu.s]).toEqual([0x2A, 1, 2, 3, 0x4444, 0x5555, 0x6666, 0x1800]);
  });

  it('BSR pushes the return address; RTS returns to it', () => {
    const { cpu, mem } = boot([0x8D, 0x02, 0x12, 0x12, 0x39]);
    cpu.s = 0x8000;
    cpu.step();
    expect(cpu.pc).toBe(0x1004);
    expect([mem[0x7FFE], mem[0x7FFF]]).toEqual([0x10, 0x02]);
    cpu.step();
    expect(cpu.pc).toBe(0x1002);
    expect(cpu.s).toBe(0x8000);
  });
});

describe('MC6809 interrupts', () => {
  function withVectors() {
    const b = boot([0x12, 0x12, 0x12, 0x12]);
    const vec = (at: number, target: number) => { b.mem[at] = target >> 8; b.mem[at + 1] = target & 0xFF; };
    vec(0xFFF2, 0x3300); vec(0xFFF4, 0x3200); vec(0xFFF6, 0x3600);
    vec(0xFFF8, 0x3800); vec(0xFFFA, 0x3A00); vec(0xFFFC, 0x3C00);
    b.cpu.s = 0x8000;
    return b;
  }

  it('IRQ stacks everything with E set, masks I only, and takes 19 cycles', () => {
    const { cpu, mem } = withVectors();
    cpu.cc = 0; cpu.setIRQ(true);
    expect(cpu.interruptPending()).toBe(true);
    expect(stepCycles(cpu)).toBe(19);
    expect(cpu.pc).toBe(0x3800);
    expect(cpu.s).toBe(0x8000 - 12);
    expect(mem[cpu.s] & CC_E).toBe(CC_E);
    expect([mem[0x7FFE], mem[0x7FFF]]).toEqual([0x10, 0x00]);
    expect(cpu.cc & (CC_I | CC_F)).toBe(CC_I);
  });

  it('a masked IRQ waits; the instruction runs instead', () => {
    const { cpu } = withVectors();
    cpu.cc = CC_I; cpu.setIRQ(true);
    expect(cpu.interruptPending()).toBe(false);
    expect(stepCycles(cpu)).toBe(2);
    expect(cpu.pc).toBe(0x1001);
  });

  it('FIRQ stacks only PC and CC with E clear, masks F and I, and takes 10 cycles', () => {
    const { cpu, mem } = withVectors();
    cpu.cc = CC_E; cpu.setFIRQ(true);
    expect(stepCycles(cpu)).toBe(10);
    expect(cpu.pc).toBe(0x3600);
    expect(cpu.s).toBe(0x8000 - 3);
    expect(mem[cpu.s] & CC_E).toBe(0);
    expect(cpu.cc & (CC_I | CC_F)).toBe(CC_I | CC_F);
  });

  it('RTI after FIRQ restores PC and CC in 6 cycles', () => {
    const { cpu, mem } = withVectors();
    mem[0x3600] = 0x3B; // RTI
    cpu.cc = 0; cpu.setFIRQ(true);
    cpu.step();
    cpu.setFIRQ(false);
    expect(stepCycles(cpu)).toBe(6);
    expect(cpu.pc).toBe(0x1000);
    expect(cpu.cc).toBe(0);
    expect(cpu.s).toBe(0x8000);
  });

  it('NMI is ignored until S is loaded, then taken through $FFFC', () => {
    const { cpu, mem } = withVectors();
    mem.set([0x10, 0xCE, 0x80, 0x00], 0x1000); // LDS #$8000
    cpu.nmi();
    expect(cpu.interruptPending()).toBe(false);
    cpu.step(); // LDS arms NMI
    cpu.nmi();
    expect(stepCycles(cpu)).toBe(19);
    expect(cpu.pc).toBe(0x3C00);
    expect(cpu.cc & (CC_I | CC_F)).toBe(CC_I | CC_F);
  });

  it('NMI beats FIRQ, and FIRQ beats IRQ', () => {
    const a = withVectors();
    a.cpu.nmiArmed = true; a.cpu.cc = 0;
    a.cpu.setIRQ(true); a.cpu.setFIRQ(true); a.cpu.nmi();
    a.cpu.step();
    expect(a.cpu.pc).toBe(0x3C00);
    const b = withVectors();
    b.cpu.cc = 0; b.cpu.setIRQ(true); b.cpu.setFIRQ(true);
    b.cpu.step();
    expect(b.cpu.pc).toBe(0x3600);
  });

  it('SWI masks F and I; SWI2 and SWI3 mask nothing', () => {
    const a = withVectors();
    a.mem[0x1000] = 0x3F; a.cpu.cc = 0;
    a.cpu.step();
    expect(a.cpu.pc).toBe(0x3A00);
    expect(a.cpu.cc & (CC_I | CC_F)).toBe(CC_I | CC_F);
    const b = withVectors();
    b.mem.set([0x10, 0x3F], 0x1000); b.cpu.cc = 0;
    b.cpu.step();
    expect(b.cpu.pc).toBe(0x3200);
    expect(b.cpu.cc & (CC_I | CC_F)).toBe(0);
    const c = withVectors();
    c.mem.set([0x11, 0x3F], 0x1000); c.cpu.cc = 0;
    c.cpu.step();
    expect(c.cpu.pc).toBe(0x3300);
  });

  it('CWAI stacks with E set, waits, then vectors without stacking again: 20 cycles', () => {
    const { cpu, mem } = withVectors();
    mem.set([0x3C, 0xEF], 0x1000); // CWAI #$EF clears I
    cpu.cc = CC_I | CC_F;
    let cycles = stepCycles(cpu);
    expect(cpu.state).toBe(M6809State.Cwai);
    expect(cpu.s).toBe(0x8000 - 12);
    expect(mem[cpu.s] & (CC_E | CC_I)).toBe(CC_E);
    expect(stepCycles(cpu)).toBe(1); // waiting
    cpu.setIRQ(true);
    cycles += stepCycles(cpu);
    expect(cycles).toBe(20);
    expect(cpu.pc).toBe(0x3800);
    expect(cpu.s).toBe(0x8000 - 12);
  });

  it('SYNC waits for a line; a masked IRQ resumes at the next instruction', () => {
    const { cpu, mem } = withVectors();
    mem.set([0x13, 0x12], 0x1000);
    cpu.cc = CC_I;
    cpu.step();
    expect(cpu.state).toBe(M6809State.Sync);
    cpu.step(); cpu.step();
    expect(cpu.pc).toBe(0x1001);
    cpu.setIRQ(true);
    cpu.step();
    expect(cpu.state).toBe(M6809State.Run);
    expect(cpu.pc).toBe(0x1002); // ran the NOP, did not vector
  });
});

// MC6809E datasheet, HALT: the CPU stops "at the end of the present
// instruction" and stays stopped without loss of data; E and Q keep running.
// While halted it does not respond to FIRQ or IRQ, but NMI (and RESET) are
// latched for later response. Leaving HALT, the next instruction runs before
// the interrupt lines are looked at: Disk BASIC 1.1's sector loops need it
// (see the header of src/cores/mc6809.ts). UNVERIFIED on silicon.
describe('MC6809 HALT', () => {
  function withVectors() {
    const b = boot([0x12, 0x12, 0x12, 0x12]); // NOPs
    const vec = (at: number, target: number) => { b.mem[at] = target >> 8; b.mem[at + 1] = target & 0xFF; };
    vec(0xFFF6, 0x3600); vec(0xFFF8, 0x3800); vec(0xFFFC, 0x3C00);
    b.cpu.s = 0x8000;
    return b;
  }

  it('a halted step is one cycle that leaves the registers and touches only $FFFF', () => {
    const { cpu, log } = withVectors();
    cpu.a = 0x5A; cpu.cc = 0;
    cpu.setHALT(true);
    expect(stepCycles(cpu)).toBe(1);
    expect(cpu.pc).toBe(0x1000);
    expect(cpu.a).toBe(0x5A);
    expect(cpu.cc).toBe(0);
    // $FFFF holds the reset vector's low byte, $00.
    expect(log).toEqual([{ addr: 0xFFFF, t: 0, write: false, val: 0x00 }]);
  });

  it('HALT raised during an instruction lets that instruction finish', () => {
    // LDA $2000 (extended, 5 cycles); the board raises HALT on the operand read.
    const { cpu, mem } = boot([0xB6, 0x20, 0x00, 0x12]);
    mem[0x2000] = 0x77;
    const read = cpu.read;
    cpu.read = (addr) => { if (addr === 0x2000) cpu.setHALT(true); return read(addr); };
    expect(stepCycles(cpu)).toBe(5);
    expect(cpu.a).toBe(0x77);
    expect(cpu.pc).toBe(0x1003);
    expect(stepCycles(cpu)).toBe(1); // halted before the NOP
    expect(cpu.pc).toBe(0x1003);
  });

  it('releasing HALT resumes at the same pc with no extra cycle', () => {
    const { cpu } = withVectors();
    cpu.setHALT(true);
    for (let i = 0; i < 3; i++) cpu.step();
    cpu.setHALT(false);
    expect(stepCycles(cpu)).toBe(2); // the NOP at $1000
    expect(cpu.pc).toBe(0x1001);
  });

  it('an unmasked IRQ is not taken while halted, and is taken one instruction after release', () => {
    const { cpu } = withVectors();
    cpu.cc = 0; cpu.setIRQ(true);
    cpu.setHALT(true);
    expect(cpu.interruptPending()).toBe(false);
    expect(stepCycles(cpu)).toBe(1);
    expect(cpu.pc).toBe(0x1000);
    cpu.setHALT(false);
    expect(cpu.interruptPending()).toBe(false);
    expect(stepCycles(cpu)).toBe(2); // the NOP at $1000
    expect(cpu.pc).toBe(0x1001);
    expect(stepCycles(cpu)).toBe(19);
    expect(cpu.pc).toBe(0x3800);
  });

  it('an unmasked FIRQ is not taken while halted', () => {
    const { cpu } = withVectors();
    cpu.cc = 0; cpu.setFIRQ(true);
    cpu.setHALT(true);
    cpu.step(); cpu.step();
    expect(cpu.pc).toBe(0x1000);
    expect(cpu.s).toBe(0x8000);
  });

  it('an NMI edge during HALT is latched and taken one instruction after release', () => {
    const { cpu } = withVectors();
    cpu.nmiArmed = true; cpu.cc = 0;
    cpu.setHALT(true);
    cpu.step();
    cpu.nmi();
    cpu.step(); cpu.step();
    expect(cpu.pc).toBe(0x1000);
    expect(cpu.nmiPending).toBe(true);
    cpu.setHALT(false);
    expect(stepCycles(cpu)).toBe(2); // the NOP at $1000
    expect(cpu.pc).toBe(0x1001);
    expect(stepCycles(cpu)).toBe(19);
    expect(cpu.pc).toBe(0x3C00);
  });

  it('an NMI already pending when no HALT intervened is taken at once', () => {
    const { cpu } = withVectors();
    cpu.nmiArmed = true; cpu.cc = 0;
    cpu.nmi();
    expect(stepCycles(cpu)).toBe(19);
    expect(cpu.pc).toBe(0x3C00);
  });

  it('a Disk BASIC style read loop paced by HALT reads each byte once, then NMI ends it', () => {
    // LDS #$8000 (arms NMI); LDX #$2000; loop: LDA $FF4B; STA ,X+; BRA loop.
    // A toy controller: DRQ rises 20 cycles after the previous data read, a
    // data read drops it, and HALT follows DRQ (HALT = !DRQ) from the loop
    // on. 30 cycles after the last byte INTRQ fires; the board then drops HALT
    // and pulses NMI. HALT acts at the end of the present instruction, so the
    // CPU stops after each LDA, before its STA; on release the STA runs
    // before the NMI is looked at, so the last byte is stored too.
    const program = [0x10, 0xCE, 0x80, 0x00, 0x8E, 0x20, 0x00, 0xB6, 0xFF, 0x4B, 0xA7, 0x80, 0x20, 0xF9];
    const { cpu, mem } = boot(program);
    mem[0xFFFC] = 0x3C; mem[0xFFFD] = 0x00;
    const sector = [0xA1, 0xB2, 0xC3, 0xD4];
    let next = 0;
    let drq = false;
    let drqAt = 40; // first byte after the set-up instructions
    let intrqAt = -1;
    const read = cpu.read;
    cpu.read = (addr) => {
      if (addr !== 0xFF4B) return read(addr);
      const v = drq ? sector[next++] : 0x00;
      drq = false;
      if (next < sector.length) drqAt = cpu.tStates + 20;
      else intrqAt = cpu.tStates + 30;
      return v;
    };
    let done = false;
    let guard = 2000;
    while (cpu.pc !== 0x3C00 && guard-- > 0) {
      if (!drq && next < sector.length && cpu.tStates >= drqAt) drq = true;
      if (intrqAt >= 0 && cpu.tStates >= intrqAt) {
        intrqAt = -1; done = true;
        cpu.setHALT(false); cpu.nmi();
      } else if (!done && cpu.tStates >= 7) cpu.setHALT(!drq);
      cpu.step();
    }
    expect(cpu.pc).toBe(0x3C00);
    expect(Array.from(mem.subarray(0x2000, 0x2004))).toEqual([0xA1, 0xB2, 0xC3, 0xD4]);
    expect(cpu.x).toBe(0x2004);
  });
});

describe('MC6809 undocumented behaviour (hoglet67)', () => {
  it('$01 is NEG direct', () => {
    const { cpu, mem } = boot([0x01, 0x20]);
    mem[0x0020] = 0x01;
    cpu.step();
    expect(mem[0x0020]).toBe(0xFF);
  });

  it('$42 XNCA is NEGA when C=0 and COMA when C=1', () => {
    const a = boot([0x42]); a.cpu.a = 0x01; a.cpu.cc = 0; a.cpu.step();
    expect(a.cpu.a).toBe(0xFF);
    const b = boot([0x42]); b.cpu.a = 0x01; b.cpu.cc = CC_C; b.cpu.step();
    expect(b.cpu.a).toBe(0xFE);
  });

  it('$4B XDECA decrements and sets C unless the operand was zero', () => {
    const a = boot([0x4B]); a.cpu.a = 0x05; a.cpu.cc = 0; a.cpu.step();
    expect(a.cpu.a).toBe(0x04);
    expect(a.cpu.cc & CC_C).toBe(CC_C);
    const b = boot([0x4B]); b.cpu.a = 0x00; b.cpu.cc = CC_C; b.cpu.step();
    expect(b.cpu.a).toBe(0xFF);
    expect(b.cpu.cc & CC_C).toBe(0);
  });

  it('$4E clears A but keeps C', () => {
    const { cpu } = boot([0x4E]);
    cpu.a = 0x55; cpu.cc = CC_C | CC_N | CC_V;
    cpu.step();
    expect(cpu.a).toBe(0);
    expect(cpu.cc & (CC_C | CC_Z | CC_N | CC_V)).toBe(CC_C | CC_Z);
  });

  it('$38 is a 4-cycle ANDCC; $1B a 2-cycle NOP', () => {
    expect(cyclesOf([0x38, 0x00])).toBe(4);
    expect(cyclesOf([0x1B])).toBe(2);
  });

  it('$18 builds CC from the old flags and the next byte', () => {
    // CC=$FF, next byte $AA (B6=0 B5=1 B4=0 B3=1 B2=0 B1=1 B0=0):
    // E=0 F=1 H=0 I=1 N=0 Z=1 V=0 C=0 → $54.
    const { cpu } = boot([0x18, 0xAA]);
    cpu.cc = 0xFF;
    expect(stepCycles(cpu)).toBe(3);
    expect(cpu.cc).toBe(0x54);
  });

  it('$87 reads its immediate byte and stores nothing, in 2 cycles', () => {
    const { cpu, log } = boot([0x87, 0x33]);
    cpu.cc = CC_Z | CC_V;
    expect(stepCycles(cpu)).toBe(2);
    expect(log.some(a => a.write)).toBe(false);
    expect(cpu.cc & (CC_N | CC_Z | CC_V)).toBe(CC_N);
  });

  it('$8F writes X\'s low byte over its own second operand byte, in 3 cycles', () => {
    const { cpu, mem } = boot([0x8F, 0x12, 0x34]);
    cpu.x = 0xABCD;
    expect(stepCycles(cpu)).toBe(3);
    expect(mem[0x1002]).toBe(0xCD);
    expect(cpu.pc).toBe(0x1003);
  });

  it('$10 $8F does the same with Y, in 4 cycles', () => {
    const { cpu, mem } = boot([0x10, 0x8F, 0x12, 0x34]);
    cpu.y = 0x1177;
    expect(stepCycles(cpu)).toBe(4);
    expect(mem[0x1003]).toBe(0x77);
  });

  it('$3E XRES stacks everything and restarts through $FFFE in 19 cycles, masks unchanged', () => {
    const { cpu } = boot([0x3E]);
    cpu.s = 0x8000; cpu.cc = 0;
    expect(stepCycles(cpu)).toBe(19);
    expect(cpu.pc).toBe(0x1000);
    expect(cpu.s).toBe(0x8000 - 12);
    expect(cpu.cc & (CC_I | CC_F)).toBe(0);
  });

  it('$14 halts and catches fire: the address counts up every cycle', () => {
    const { cpu, log } = boot([0x14]);
    cpu.step();
    expect(cpu.state).toBe(M6809State.Hcf);
    log.length = 0;
    cpu.step(); cpu.step(); cpu.step();
    expect(log.map(a => a.addr)).toEqual([0x1001, 0x1002, 0x1003]);
  });

  it('only the first prefix counts; each further one costs a cycle', () => {
    const { cpu } = boot([0x10, 0x11, 0x8E, 0x12, 0x34]); // page 2: LDY #$1234
    expect(stepCycles(cpu)).toBe(5);
    expect(cpu.y).toBe(0x1234);
  });

  it('an undefined page-3 opcode runs as page 1 plus the prefix cycle', () => {
    const { cpu } = boot([0x11, 0x86, 0x42]); // LDA #$42
    expect(stepCycles(cpu)).toBe(3);
    expect(cpu.a).toBe(0x42);
  });

  it('$10 $20 is a long BRA taking 6 cycles', () => {
    const { cpu } = boot([0x10, 0x20, 0x00, 0x10]);
    expect(stepCycles(cpu)).toBe(6);
    expect(cpu.pc).toBe(0x1014);
  });

  it('$10 $C3 sets ADDD\'s flags without writing D', () => {
    const { cpu } = boot([0x10, 0xC3, 0x00, 0x01]);
    cpu.d = 0x7FFF;
    cpu.step();
    expect(cpu.d).toBe(0x7FFF);
    expect(cpu.cc & (CC_N | CC_V)).toBe(CC_N | CC_V);
  });
});
