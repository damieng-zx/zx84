/**
 * The 8048 core against Intel's MCS-48 Family User's Manual (July 1978).
 *
 * Expected values are worked out by hand from the manual's instruction
 * descriptions (chapter 4), interrupt logic (2.1.9), timer (2.1.10) and memory
 * bank rules (3.1.2). The two timer figures marked "real 8048" are measurements
 * on hardware, quoted in the notes of MAME's MCS-48 driver.
 */

import { describe, it, expect } from 'vitest';
import { Mcs48, Mcs48Count, PSW_AC, PSW_BS, PSW_CY, PSW_F0 } from '@/cores/mcs48.ts';

function boot(program: number[], at = 0) {
  const cpu = new Mcs48();
  const rom = new Uint8Array(0x1000);
  rom.set(program, at);
  const ext = new Uint8Array(0x100);
  cpu.readProgram = a => rom[a];
  cpu.readExternal = a => ext[a];
  cpu.writeExternal = (a, v) => { ext[a] = v; };
  cpu.reset();
  cpu.pc = at;
  return { cpu, rom, ext };
}

function run(cpu: Mcs48, steps: number): void {
  for (let i = 0; i < steps; i++) cpu.step();
}

const NOP = 0x00;

describe('8048 instruction lengths and cycles', () => {
  // From the instruction set summary (4-5) and code table: everything is one
  // byte and one cycle but these.
  const twoBytes = new Set([
    0x03, 0x13, 0x23, 0x43, 0x53, 0xD3,                         // op A,#data
    0x04, 0x24, 0x44, 0x64, 0x84, 0xA4, 0xC4, 0xE4,             // JMP
    0x14, 0x34, 0x54, 0x74, 0x94, 0xB4, 0xD4, 0xF4,             // CALL
    0x12, 0x32, 0x52, 0x72, 0x92, 0xB2, 0xD2, 0xF2,             // JBb
    0x16, 0x26, 0x36, 0x46, 0x56, 0x76, 0x86, 0x96, 0xB6, 0xC6, 0xE6, 0xF6,
    0x88, 0x89, 0x8A, 0x98, 0x99, 0x9A,                         // ORL/ANL port,#data
    0xB0, 0xB1, 0xB8, 0xB9, 0xBA, 0xBB, 0xBC, 0xBD, 0xBE, 0xBF, // MOV reg,#data
    0xE8, 0xE9, 0xEA, 0xEB, 0xEC, 0xED, 0xEE, 0xEF,             // DJNZ
  ]);
  const oneByteTwoCycles = new Set([
    0x02, 0x08, 0x09, 0x0A, 0x39, 0x3A,                         // OUTL, INS, IN
    0x0C, 0x0D, 0x0E, 0x0F, 0x3C, 0x3D, 0x3E, 0x3F,             // MOVD
    0x8C, 0x8D, 0x8E, 0x8F, 0x9C, 0x9D, 0x9E, 0x9F,             // ORLD, ANLD
    0x80, 0x81, 0x90, 0x91, 0xA3, 0xE3, 0xB3, 0x83, 0x93,       // MOVX, MOVP, JMPP, RET
  ]);

  it('takes the cycles the manual gives, for all 256 opcodes', () => {
    const wrong: string[] = [];
    for (let op = 0; op < 256; op++) {
      const { cpu } = boot([op, 0]);
      cpu.step();
      const want = twoBytes.has(op) || oneByteTwoCycles.has(op) ? 2 : 1;
      if (cpu.tStates !== want) wrong.push(`${op.toString(16)}: ${cpu.tStates}`);
    }
    expect(wrong).toEqual([]);
  });

  it('falls through to the next instruction when it does not jump', () => {
    const jumps = new Set([0x83, 0x93, 0xB3]);
    const wrong: string[] = [];
    for (let op = 0; op < 256; op++) {
      const isJumpOrCall = (op & 0x0F) === 4;
      if (jumps.has(op) || isJumpOrCall) continue;
      const len = twoBytes.has(op) ? 2 : 1;
      // Operand = the next address, so a taken branch lands there too.
      const { cpu } = boot([op, 0x12], 0x10);
      cpu.step();
      if (cpu.pc !== 0x10 + len) wrong.push(`${op.toString(16)}: ${cpu.pc.toString(16)}`);
    }
    expect(wrong).toEqual([]);
  });
});

describe('8048 arithmetic', () => {
  const add = (a: number, b: number, op = 0x03, psw = 0) => {
    const { cpu } = boot([op, b]);
    cpu.a = a;
    cpu.psw = psw;
    cpu.step();
    return [cpu.a, cpu.psw & (PSW_CY | PSW_AC)];
  };

  it.each([
    [0x0F, 0x01, 0x10, PSW_AC],
    [0xF0, 0x10, 0x00, PSW_CY],
    [0xFF, 0x01, 0x00, PSW_CY | PSW_AC],
    [0x7F, 0x80, 0xFF, 0],
  ])('ADD %i + %i', (a, b, sum, flags) => {
    expect(add(a, b)).toEqual([sum, flags]);
  });

  it('ADD ignores the carry in, and ADDC adds it to both nibbles', () => {
    expect(add(0x00, 0x00, 0x03, PSW_CY)).toEqual([0x00, 0]);
    expect(add(0x0F, 0x00, 0x13, PSW_CY)).toEqual([0x10, PSW_AC]);
    expect(add(0xFF, 0x00, 0x13, PSW_CY)).toEqual([0x00, PSW_CY | PSW_AC]);
    expect(add(0xFF, 0xFF, 0x13, PSW_CY)).toEqual([0xFF, PSW_CY | PSW_AC]);
  });

  it.each([
    // The manual's own example (4-13).
    [0x9B, 0, 0x01, true],
    [0x0A, 0, 0x10, false],
    [0x99, 0, 0x99, false],
    [0x9A, 0, 0x00, true],
    [0x00, PSW_AC, 0x06, false],   // 8 + 8
    [0x32, PSW_CY, 0x92, true],    // a carry in always adds 60
    [0xFA, 0, 0x60, true],         // the first +6 overflows
  ])('DA A of %i with flags %i', (a, psw, want, carry) => {
    const { cpu } = boot([0x57]);
    cpu.a = a;
    cpu.psw = psw;
    cpu.step();
    expect([cpu.a, (cpu.psw & PSW_CY) !== 0]).toEqual([want, carry]);
  });

  it('INC and DEC wrap and leave the carry alone', () => {
    const { cpu } = boot([0x17, 0x07, 0x18, 0xC8]);
    cpu.a = 0xFF;
    cpu.ram[0] = 0xFF;
    cpu.step();
    expect([cpu.a, cpu.psw]).toEqual([0, 0]);
    cpu.step();
    expect([cpu.a, cpu.psw]).toEqual([0xFF, 0]);
    cpu.step();
    expect(cpu.ram[0]).toBe(0);
    cpu.step();
    expect(cpu.ram[0]).toBe(0xFF);
  });

  it.each([
    ['RL', 0xE7, 0x81, 0, 0x03, 0],
    ['RLC', 0xF7, 0x81, 0, 0x02, PSW_CY],
    ['RLC with carry', 0xF7, 0x01, PSW_CY, 0x03, 0],
    ['RR', 0x77, 0x81, 0, 0xC0, 0],
    ['RRC', 0x67, 0x81, 0, 0x40, PSW_CY],
    ['RRC with carry', 0x67, 0x80, PSW_CY, 0xC0, 0],
    ['SWAP', 0x47, 0x1E, 0, 0xE1, 0],
    ['CPL', 0x37, 0x6A, 0, 0x95, 0],
  ])('%s', (_name, op, a, psw, want, flags) => {
    const { cpu } = boot([op as number]);
    cpu.a = a as number;
    cpu.psw = psw as number;
    cpu.step();
    expect([cpu.a, cpu.psw]).toEqual([want, flags]);
  });
});

describe('8048 data memory', () => {
  it('SEL RB1 puts R0-R7 at 24-31', () => {
    const { cpu } = boot([0xD5, 0xB8, 0x11, 0xBF, 0x22, 0xC5, 0xB8, 0x33]);
    run(cpu, 5);
    expect([cpu.ram[24], cpu.ram[31], cpu.ram[0]]).toEqual([0x11, 0x22, 0x33]);
  });

  it('@R uses only the low six bits of the pointer in 64 bytes of RAM', () => {
    const { cpu } = boot([0xA0]);
    cpu.ram[0] = 0xE5;
    cpu.a = 0x77;
    cpu.step();
    expect(cpu.ram[0x25]).toBe(0x77);
  });

  it('MOVX uses all eight, and leaves internal RAM alone', () => {
    const { cpu, ext } = boot([0x91, 0x81]);
    cpu.ram[1] = 0xC7;
    cpu.a = 0x5A;
    cpu.step();
    expect(ext[0xC7]).toBe(0x5A);
    ext[0xC7] = 0xA5;
    cpu.step();
    expect(cpu.a).toBe(0xA5);
    expect(cpu.ram[0x07]).toBe(0);
  });

  it('XCHD swaps the low nibbles only', () => {
    const { cpu } = boot([0x30]);
    cpu.ram[0] = 0x20;
    cpu.ram[0x20] = 0x12;
    cpu.a = 0x34;
    cpu.step();
    expect([cpu.a, cpu.ram[0x20]]).toEqual([0x32, 0x14]);
  });

  it('MOVX is made in the second cycle', () => {
    const { cpu } = boot([NOP, 0x80]);
    let at = -1;
    cpu.readExternal = () => { at = cpu.tStates; return 0; };
    run(cpu, 2);
    expect(at).toBe(3);
  });
});

describe('8048 PSW and stack', () => {
  it('bit 3 reads as 1', () => {
    const { cpu } = boot([0xC7]);
    cpu.step();
    expect(cpu.a).toBe(0x08);
  });

  it('CALL stores the PC and PSW 4-7 at 8, and counts the stack up', () => {
    const { cpu } = boot([0x54, 0x34], 0x3FE);
    cpu.psw = PSW_CY | PSW_F0;
    cpu.step();
    expect([cpu.ram[8], cpu.ram[9]]).toEqual([0x00, 0xA4]); // return to $400
    expect([cpu.pc, cpu.psw]).toEqual([0x234, PSW_CY | PSW_F0 | 1]);
  });

  it('RET keeps the flags as they are, RETR brings the old ones back', () => {
    for (const [op, want] of [[0x83, PSW_BS], [0x93, PSW_CY]] as const) {
      const { cpu, rom } = boot([0x14, 0x40]);
      rom.set([0x97, 0xD5, op], 0x40); // CLR C, SEL RB1, return
      cpu.psw = PSW_CY;
      run(cpu, 4);
      expect([cpu.pc, cpu.psw]).toEqual([2, want]);
    }
  });

  it('the ninth level overwrites the first', () => {
    const { cpu } = boot([0x14, 0x00]);
    run(cpu, 8);
    expect(cpu.sp).toBe(0);
    cpu.ram[8] = 0x99;
    cpu.step();
    expect([cpu.ram[8], cpu.sp]).toEqual([2, 1]);
  });
});

describe('8048 program addressing', () => {
  it('counting does not carry into bit 11', () => {
    const { cpu } = boot([NOP], 0x7FF);
    cpu.step();
    expect(cpu.pc).toBe(0);
    cpu.pc = 0xFFF;
    cpu.step();
    expect(cpu.pc).toBe(0x800);
  });

  it('SEL MB1 waits for the next JMP', () => {
    const { cpu, rom } = boot([0xF5, NOP, 0x24, 0x10]);
    rom.set([0xE5, NOP, 0x04, 0x20], 0x910);
    run(cpu, 2);
    expect(cpu.pc).toBe(2);
    cpu.step();
    expect(cpu.pc).toBe(0x910);
    run(cpu, 3);
    expect(cpu.pc).toBe(0x020);
  });

  it('a conditional jump at the end of a page goes to the next page', () => {
    // 4-15: "If the DJNZ instruction begins in location 255 of a page, it must
    // jump to a target address on the following page."
    const { cpu, rom } = boot([0xE8], 0x1FF);
    rom[0x200] = 0x40;
    cpu.ram[0] = 2;
    cpu.step();
    expect(cpu.pc).toBe(0x240);
  });

  it('MOVP reads the current page, or the next from location 255', () => {
    const { cpu, rom } = boot([0xA3], 0x120);
    rom[0x155] = 0x11;
    rom[0x255] = 0x22;
    rom[0x1FF] = 0xA3;
    cpu.a = 0x55;
    cpu.step();
    expect(cpu.a).toBe(0x11);
    cpu.pc = 0x1FF;
    cpu.a = 0x55;
    cpu.step();
    expect([cpu.a, cpu.pc]).toEqual([0x22, 0x200]);
  });

  it('MOVP3 reads page 3 of bank 0 from anywhere', () => {
    const { cpu, rom } = boot([0xE3], 0x900);
    rom[0x307] = 0x3F;
    cpu.a = 7;
    cpu.step();
    expect([cpu.a, cpu.pc]).toEqual([0x3F, 0x901]);
  });

  it('JMPP goes through the table in its page', () => {
    const { cpu, rom } = boot([0xB3], 0x200);
    rom[0x20F] = 0x80;
    cpu.a = 0x0F;
    cpu.step();
    expect(cpu.pc).toBe(0x280);
  });

  it('JBb tests the bit in the opcode', () => {
    for (let bit = 0; bit < 8; bit++) {
      const { cpu } = boot([0x12 | (bit << 5), 0x80]);
      cpu.a = 1 << bit;
      cpu.step();
      expect(cpu.pc).toBe(0x80);
      cpu.pc = 0;
      cpu.a ^= 0xFF;
      cpu.step();
      expect(cpu.pc).toBe(2);
    }
  });
});

describe('8048 ports', () => {
  it('reads the pins, held low by its own latch', () => {
    const { cpu } = boot([0x99, 0x0F, 0x09]);
    cpu.readPort = () => 0xF3;
    run(cpu, 2);
    expect(cpu.a).toBe(0x03);
  });

  it('ANL and ORL work on the latch, not the pins', () => {
    const { cpu } = boot([0x9A, 0xF0, 0x8A, 0x01]);
    const out: number[] = [];
    cpu.readPort = () => 0x00;
    cpu.writePort = (_p, v) => out.push(v);
    run(cpu, 2);
    expect(out).toEqual([0xF0, 0xF1]);
  });

  it('MOVD passes one nibble, and a read clears the top of A', () => {
    const { cpu } = boot([0x3D, 0x0F]);
    const seen: number[][] = [];
    cpu.expander = (op, port, val) => { seen.push([op, port, val]); return 0x0A; };
    cpu.a = 0xC5;
    run(cpu, 2);
    expect(seen).toEqual([[1, 5, 5], [0, 7, 5]]);
    expect(cpu.a).toBe(0x0A);
  });
});

describe('8048 timer', () => {
  /** MOV A,T after STRT T and `nops` NOPs, from a count of $FF. */
  function timerAfter(nops: number): number {
    const { cpu } = boot([0x55, ...new Array<number>(nops).fill(NOP), 0x42]);
    cpu.timer = 0xFF;
    run(cpu, nops + 2);
    return cpu.a;
  }

  it('real 8048: $FF still reads as $FF after 31 NOPs and as 0 after 32', () => {
    expect([timerAfter(31), timerAfter(32)]).toEqual([0xFF, 0x00]);
  });

  it('then counts every 32 cycles', () => {
    expect([timerAfter(63), timerAfter(64)]).toEqual([0x00, 0x01]);
  });

  it('real 8048: the interrupt comes after 34 one-cycle instructions', () => {
    const { cpu, rom } = boot([0x25, 0x55], 0x10);
    rom.fill(0x17, 0x12, 0x80); // INC A
    cpu.timer = 0xFF;
    let guard = 0;
    while (cpu.pc !== 0x007 && guard++ < 100) cpu.step();
    expect(cpu.a).toBe(0x22);
  });

  it('STRT T clears the prescaler, not the count', () => {
    const { cpu } = boot([0x55, ...new Array<number>(20).fill(NOP), 0x55, ...new Array<number>(31).fill(NOP), 0x42]);
    cpu.timer = 0x40;
    run(cpu, 54);
    expect(cpu.a).toBe(0x40);
  });

  it('JTF jumps once: testing the flag clears it', () => {
    const { cpu } = boot([0x16, 0x10]);
    cpu.timerFlag = true;
    cpu.step();
    expect(cpu.pc).toBe(0x10);
    cpu.pc = 0;
    cpu.step();
    expect(cpu.pc).toBe(2);
  });

  it('JTF keeps an overflow that comes in its second cycle', () => {
    // The flag is sampled and cleared in the first cycle.
    const { cpu } = boot([0x16, 0x10]);
    cpu.counting = Mcs48Count.Counter;
    cpu.timer = 0xFF;
    const t1 = [true, false];
    cpu.readT1 = () => t1.shift() ?? false;
    cpu.step();
    expect([cpu.pc, cpu.timerFlag]).toEqual([2, true]);
  });

  it('reset stops it and leaves the count', () => {
    const { cpu } = boot([0x55]);
    cpu.timer = 0x55;
    cpu.step();
    cpu.reset();
    expect([cpu.counting, cpu.timer]).toEqual([Mcs48Count.Stopped, 0x55]);
  });

  it('as a counter, it counts high-to-low edges on T1', () => {
    const { cpu } = boot([0x45, ...new Array<number>(40).fill(NOP)]);
    // Low when the counter starts, then 0 0 0 1 1 1 0 0 0 1 1 1 0 …
    cpu.readT1 = () => Math.floor(cpu.tStates / 3) % 2 === 1;
    run(cpu, 1 + 18); // through cycle 19: falls at 6, 12 and 18
    expect(cpu.timer).toBe(3);
  });
});

describe('8048 interrupts', () => {
  it('enters at 3 with the return address and PSW saved, in two cycles', () => {
    const { cpu } = boot([0x05, NOP, NOP], 0x20);
    let low = false;
    cpu.intLow = () => low;
    cpu.step();
    low = true;
    cpu.psw |= PSW_CY;
    cpu.step();
    const before = cpu.tStates;
    cpu.step();
    expect([cpu.pc, cpu.tStates - before]).toEqual([3, 2]);
    expect([cpu.ram[8], cpu.ram[9]]).toEqual([0x22, PSW_CY]);
  });

  it('INT is sampled in the last cycle, so a pulse during the first is missed', () => {
    const { cpu } = boot([0x05, 0x23, 0x00, NOP]);
    cpu.intLow = () => cpu.tStates === 2; // the first cycle of MOV A,#
    run(cpu, 3);
    expect(cpu.pc).toBe(4);
  });

  it('a level held low waits for RETR, then interrupts again at once', () => {
    const { cpu, rom } = boot([0x05, NOP, NOP, 0x93], 0);
    rom[3] = 0x93; // RETR
    cpu.intLow = () => true;
    run(cpu, 2);
    expect(cpu.pc).toBe(3);
    cpu.step();
    expect(cpu.pc).toBe(1);
    cpu.step();
    expect(cpu.pc).toBe(3);
  });

  it('INT wins over the timer, whose request waits', () => {
    const { cpu, rom } = boot([NOP, NOP], 0x20);
    rom[3] = 0x93;
    let low = true;
    cpu.intLow = () => low;
    cpu.intEnabled = true;
    cpu.timerIntEnabled = true;
    cpu.timerRequest = true;
    run(cpu, 2);
    expect(cpu.pc).toBe(3);
    low = false;
    run(cpu, 2);
    expect(cpu.pc).toBe(7);
    expect(cpu.timerRequest).toBe(false);
  });

  it('an overflow with the timer interrupt off sets the flag only', () => {
    const { cpu } = boot([0x55, ...new Array<number>(40).fill(NOP), 0x25, NOP, NOP], 0x10);
    cpu.timer = 0xFF;
    run(cpu, 44);
    expect([cpu.timerFlag, cpu.timerRequest, cpu.inInterrupt]).toEqual([true, false, false]);
  });

  it('DIS TCNTI drops a waiting request', () => {
    const { cpu } = boot([0x35, 0x25, NOP, NOP], 0x10);
    cpu.timerIntEnabled = true;
    cpu.timerRequest = true;
    run(cpu, 4);
    expect(cpu.inInterrupt).toBe(false);
  });

  it('holds address bit 11 at 0 in the routine and gives it back on RETR', () => {
    const { cpu, rom } = boot([NOP, NOP], 0x900);
    rom.set([0x04, 0x40], 3);  // JMP $040
    rom[0x40] = 0x93;
    let low = true;
    cpu.intLow = () => low;
    cpu.intEnabled = true;
    cpu.bank = 0x800;
    run(cpu, 2);
    low = false;
    cpu.step();
    expect(cpu.pc).toBe(0x040);
    cpu.step();
    expect([cpu.pc, cpu.bank]).toEqual([0x901, 0x800]);
  });

  // "Sample condition" is state 3 of cycle 1 in the manual's timing chart; the
  // second cycle fetches the address.
  it.each([
    ['JT1', 0x56, 'readT1'], ['JNT1', 0x46, 'readT1'],
    ['JT0', 0x36, 'readT0'], ['JNT0', 0x26, 'readT0'], ['JNI', 0x86, 'intLow'],
  ] as const)('%s samples its pin in the first cycle', (name, op, pin) => {
    const { cpu } = boot([op, 0x30]);
    const wanted = !name.startsWith('JNT');
    cpu[pin] = () => (cpu.tStates < 2) === wanted;
    cpu.step();
    expect(cpu.pc).toBe(0x30);
  });

  it('JNI tests the pin with the interrupt disabled', () => {
    const { cpu } = boot([0x86, 0x30]);
    cpu.intLow = () => true;
    cpu.step();
    expect(cpu.pc).toBe(0x30);
  });
});
