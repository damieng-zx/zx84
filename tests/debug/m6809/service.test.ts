/**
 * M6809DebugService against a bare MC6809 core and a flat 64K memory.
 * Expected registers, stack contents and cycle counts are worked out by hand
 * from the MC6809 datasheet (JSR ext 8, BSR 7, LDA # 2, RTS 5, NOP 2,
 * PSHS/PULS 5 + 1 per byte; JSR pushes PCL then PCH, so the return address
 * reads big-endian from S).
 */

import { describe, it, expect } from 'vitest';
import { MC6809, M6809State, CC_I, CC_F, CC_E, CC_Z } from '@/cores/mc6809.ts';
import { M6809DebugService, m6809Cpu, ccString, type M6809DebugTarget } from '@/debug/m6809/service.ts';
import type { Machine } from '@/machines/machine.ts';

function harness(program: Record<number, number[]> = {}) {
  const cpu = new MC6809();
  const mem = new Uint8Array(0x10000);
  for (const [at, bytes] of Object.entries(program)) mem.set(bytes, Number(at));
  cpu.read = a => mem[a & 0xFFFF];
  cpu.write = (a, v) => { mem[a & 0xFFFF] = v & 0xFF; };
  cpu.pc = 0x1000;
  cpu.s = 0x0400;
  cpu.cc = CC_I | CC_F;
  cpu.tStates = 0;
  const target = {
    cpu,
    descriptor: { cpuFamily: 'm6809' },
    memory: { readByte: (a: number) => mem[a & 0xFFFF], snapshot: () => mem.slice() },
    breakpoints: new Set<number>(),
    startTrace: () => {}, stopTrace: () => '', traceSession: () => null,
    ocrScreenForMcp: () => '',
  } as unknown as M6809DebugTarget;
  return { cpu, mem, dbg: new M6809DebugService(target), target };
}

describe('registers', () => {
  it('lists the 6809 register file and CC flags E F H I N Z V C in bit order', () => {
    const { cpu, dbg } = harness();
    cpu.a = 0x12; cpu.b = 0x34; cpu.x = 0x5678; cpu.dp = 0xC8;
    cpu.cc = CC_E | CC_I | CC_Z; // $94
    const snap = dbg.regs();
    expect(snap.regs.map(r => r.name)).toEqual(['A', 'B', 'D', 'DP', 'X', 'Y', 'U', 'CC', 'S', 'PC']);
    expect(snap.regs.find(r => r.name === 'D')).toMatchObject({ width: 16, value: 0x1234 });
    expect(snap.flags.map(f => f.name)).toEqual(['E', 'F', 'H', 'I', 'N', 'Z', 'V', 'C']);
    expect(snap.flags.filter(f => f.set).map(f => f.name)).toEqual(['E', 'I', 'Z']);
    expect(snap.sp).toBe(0x0400);
    // I set masks IRQ: interrupts shown disabled.
    expect(snap.iff1).toBe(false);
    expect(snap.halted).toBe(false);
    expect(ccString(0x94)).toBe('E--I-Z--');
  });

  it('reports a CPU waiting in SYNC as halted', () => {
    const { cpu, dbg } = harness();
    cpu.state = M6809State.Sync;
    expect(dbg.regs().halted).toBe(true);
  });

  it('D splits into A (high) and B (low)', () => {
    const { cpu, dbg } = harness();
    expect(dbg.setReg('d', 0xBEEF)).toBe(true);
    expect([cpu.a, cpu.b]).toEqual([0xBE, 0xEF]);
    expect(dbg.getReg('D')).toBe(0xBEEF);
    expect(dbg.getReg('A')).toBe(0xBE);
  });

  it('a debugger write to S does not arm NMI', () => {
    const { cpu, dbg } = harness();
    cpu.nmiArmed = false;
    dbg.setReg('S', 0x0300);
    expect(cpu.s).toBe(0x0300);
    expect(cpu.nmiArmed).toBe(false);
  });

  it('unknown registers are refused', () => {
    const { dbg } = harness();
    expect(dbg.getReg('HL')).toBeNull();
    expect(dbg.setReg('IX', 1)).toBe(false);
  });

  it('names the family and finds the CPU only on a 6809 machine', () => {
    const { cpu, dbg, target } = harness();
    expect(dbg.cpuFamily).toBe('m6809');
    expect(dbg.ports).toBeNull();
    expect(m6809Cpu(target)).toBe(cpu);
    expect(m6809Cpu({ descriptor: { cpuFamily: 'm6502' } } as unknown as Machine)).toBeNull();
  });
});

describe('stepping', () => {
  //   1000 BD 20 00  JSR $2000
  //   1003 12        NOP
  //   2000 86 05     LDA #$05
  //   2002 39        RTS
  const CALL = { 0x1000: [0xBD, 0x20, 0x00, 0x12], 0x2000: [0x86, 0x05, 0x39] };

  it('step over runs a JSR and its subroutine to the next instruction', () => {
    const { cpu, dbg } = harness(CALL);
    dbg.stepOver();
    expect(cpu.pc).toBe(0x1003);
    expect(cpu.a).toBe(0x05);
    expect(cpu.s).toBe(0x0400);
    expect(cpu.tStates).toBe(8 + 2 + 5);
  });

  it('step over a BSR', () => {
    // 1000 8D 0E  BSR $1010 · 1010 39 RTS
    const { cpu, dbg } = harness({ 0x1000: [0x8D, 0x0E, 0x12], 0x1010: [0x39] });
    dbg.stepOver();
    expect(cpu.pc).toBe(0x1002);
    expect(cpu.tStates).toBe(7 + 5);
  });

  it('step over anything else runs one instruction', () => {
    const { cpu, dbg } = harness({ 0x1000: [0x86, 0x01, 0x86, 0x02] });
    dbg.stepOver();
    expect(cpu.pc).toBe(0x1002);
    expect(cpu.a).toBe(0x01);
  });

  it('step into enters the subroutine', () => {
    const { cpu, dbg } = harness(CALL);
    dbg.stepInto();
    expect(cpu.pc).toBe(0x2000);
    expect(cpu.s).toBe(0x03FE);
  });

  it('step out stops after the PULS PC that leaves the routine', () => {
    // Inside a routine called from $1003's caller: return address $1003 at S.
    //   2000 34 02  PSHS A
    //   2002 86 07  LDA #$07
    //   2004 35 82  PULS A,PC
    const { cpu, mem, dbg } = harness({ 0x2000: [0x34, 0x02, 0x86, 0x07, 0x35, 0x82] });
    cpu.pc = 0x2000; cpu.s = 0x03FE; cpu.a = 0x55;
    mem[0x03FE] = 0x10; mem[0x03FF] = 0x03;
    dbg.stepOut();
    expect(cpu.pc).toBe(0x1003);
    expect(cpu.s).toBe(0x0400);
    expect(cpu.a).toBe(0x55); // PULS restored it
  });

  it('step out skips the return of a deeper call', () => {
    //   2000 BD 30 00  JSR $3000
    //   2003 39        RTS
    //   3000 39        RTS   (returns to 2003; S back to where it started)
    const { cpu, mem, dbg } = harness({ 0x2000: [0xBD, 0x30, 0x00, 0x39], 0x3000: [0x39] });
    cpu.pc = 0x2000; cpu.s = 0x03FE;
    mem[0x03FE] = 0x10; mem[0x03FF] = 0x03;
    dbg.stepOut();
    expect(cpu.pc).toBe(0x1003);
    expect(cpu.s).toBe(0x0400);
  });
});

describe('return stack', () => {
  it('reads big-endian words from S, innermost first', () => {
    const { cpu, mem, dbg } = harness();
    cpu.s = 0x03FC;
    mem.set([0x12, 0x34, 0x56, 0x78], 0x03FC);
    expect(dbg.returnStack(2)).toEqual([0x1234, 0x5678]);
  });

  it('a synthetic return pulls PC from S', () => {
    const { cpu, mem, dbg } = harness();
    cpu.s = 0x03FE;
    mem.set([0xF1, 0x92], 0x03FE);
    dbg.returnFromCall();
    expect(cpu.pc).toBe(0xF192);
    expect(cpu.s).toBe(0x0400);
  });
});

describe('text', () => {
  it('disassembly rows carry bytes and plain text', () => {
    const { dbg } = harness({ 0x1000: [0xBD, 0x20, 0x00, 0x12] });
    expect(dbg.disasm(0x1000, 2)).toEqual([
      { addr: 0x1000, bytes: 'BD 20 00', text: 'JSR $2000', length: 3, isTerminal: false },
      { addr: 0x1003, bytes: '12', text: 'NOP', length: 1, isTerminal: false },
    ]);
  });

  it('step line: pc, instruction, registers, cycles', () => {
    const { cpu, dbg } = harness({ 0x1000: [0x86, 0x05] });
    cpu.b = 0x01; cpu.x = 0xC880; cpu.dp = 0xD0; cpu.tStates = 123;
    expect(dbg.stepLine()).toBe(
      '1000  LDA #$05            A=00 B=01 X=C880 Y=0000 U=0000 S=0400 CC=50 DP=D0  T=123');
  });
});
