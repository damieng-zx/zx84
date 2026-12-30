/**
 * Mcs48DebugService and Mcs48Trace against a bare 8048 core. Expected
 * registers, stack contents and cycle counts are worked out by hand from the
 * MCS-48 manual (CALL, RET, MOVX and jumps 2 cycles; MOV A,R and INC 1).
 */

import { describe, it, expect } from 'vitest';
import { Mcs48, PSW_BS, PSW_CY } from '@/cores/mcs48.ts';
import { Mcs48DebugService, mcs48Cpu, mcs48Flags, type Mcs48DebugTarget } from '@/debug/mcs48/service.ts';
import { Mcs48Trace } from '@/debug/mcs48/trace.ts';
import { BEAM_PC, type BeamEntry } from '@/debug/beam-log.ts';
import type { Machine } from '@/machines/machine.ts';
import { FLAG_REGS, formatEntry, packRegs } from '../../../mcp/beam.ts';

function harness(program: Record<number, number[]> = {}) {
  const cpu = new Mcs48();
  const mem = new Uint8Array(0x10000);
  const ext = new Uint8Array(0x100);
  for (const [at, bytes] of Object.entries(program)) mem.set(bytes, Number(at));
  cpu.readProgram = a => mem[a];
  cpu.readExternal = a => ext[a];
  cpu.writeExternal = (a, v) => { ext[a] = v; };
  const target = {
    cpu,
    descriptor: { cpuFamily: 'mcs48' },
    memory: { readByte: (a: number) => mem[a & 0xFFFF], snapshot: () => mem.slice() },
    breakpoints: new Set<number>(),
    startTrace: () => {}, stopTrace: () => '', traceSession: () => null, ocrScreenForMcp: () => '',
  } as unknown as Mcs48DebugTarget;
  return { cpu, mem, ext, target, dbg: new Mcs48DebugService(target) };
}

describe('8048 registers', () => {
  it('R0-R7 follow the selected bank', () => {
    const { cpu, dbg } = harness();
    cpu.ram[2] = 0x11;
    cpu.ram[26] = 0x22;
    expect(dbg.getReg('R2')).toBe(0x11);
    cpu.psw = PSW_BS;
    expect(dbg.getReg('r2')).toBe(0x22);
    dbg.setReg('R7', 0x99);
    expect(cpu.ram[31]).toBe(0x99);
    expect(dbg.regs().regs.find(r => r.name === 'R2')?.value).toBe(0x22);
  });

  it('the PSW reads with bit 3 set, and unknown names are refused', () => {
    const { cpu, dbg } = harness();
    cpu.psw = PSW_CY | 2;
    expect(dbg.getReg('PSW')).toBe(0x8A);
    expect(dbg.getReg('HL')).toBeNull();
    expect(dbg.setReg('X', 1)).toBe(false);
    expect(mcs48Flags(cpu)).toBe('C------');
  });

  it('finds the CPU only on an 8048 machine', () => {
    const { cpu, target } = harness();
    expect(mcs48Cpu(target)).toBe(cpu);
    expect(mcs48Cpu({ descriptor: { cpuFamily: 'z80' } } as unknown as Machine)).toBeNull();
  });

  it('external data is the port space', () => {
    const { ext, dbg } = harness();
    dbg.ports.out(0xA0, 0x28);
    expect([ext[0xA0], dbg.ports.in(0xA0)]).toEqual([0x28, 0x28]);
  });

  it('a beam log entry keeps every register it prints', () => {
    const { cpu, dbg } = harness();
    cpu.ram.set([1, 2, 3, 4, 5, 6, 7, 0xF8]);
    cpu.a = 0x5A; cpu.timer = 0xC3; cpu.p1 = 0xF7;
    const spec = { services: { debug: dbg }, beamInfo: () => null, kind: 'test' } as unknown as Machine;
    const [regLo, regHi, regX0, regX1] = packRegs(spec);
    const e: BeamEntry = {
      kind: BEAM_PC, frame: 0, t: 5, pc: 0x400, addr: 0x400, value: 0, flags: FLAG_REGS, regLo, regHi, regX0, regX1,
    };
    expect(formatEntry(spec, e, { offset: 0, limit: 1, showT: false, relDisplay: false }))
      .toBe('0 0 5 0400  [A=5A R=01 02 03 04 05 06 07 F8 PSW=08 T=C3 P1=F7]');
  });
});

describe('8048 stepping', () => {
  // 000 CALL $010 · 002 NOP;  010 CALL $020 · 012 INC A · 013 RET;  020 RET
  const CALLS = { 0x000: [0x14, 0x10, 0x00], 0x010: [0x14, 0x20, 0x17, 0x83], 0x020: [0x83] };

  it('step over runs a call and the calls inside it', () => {
    const { cpu, dbg } = harness(CALLS);
    dbg.stepOver();
    expect([cpu.pc, cpu.a, cpu.sp, cpu.tStates]).toEqual([0x002, 1, 0, 2 + 2 + 2 + 1 + 2]);
  });

  it('step into goes in, and step out skips the return of a deeper call', () => {
    const { cpu, dbg } = harness(CALLS);
    dbg.stepInto();
    expect([cpu.pc, cpu.sp]).toEqual([0x010, 1]);
    dbg.stepOut();
    expect([cpu.pc, cpu.sp]).toEqual([0x002, 0]);
  });

  it('lists the return addresses innermost first, and can take one', () => {
    const { cpu, dbg } = harness({ 0x9FE: [0xF4, 0x00] });
    cpu.pc = 0x9FE;
    cpu.ram.set([0x34, 0xF2], 8); // $234 with PSW bits above it
    cpu.sp = 1;
    cpu.step();
    expect(dbg.returnStack(2)).toEqual([0xA00, 0x234]);
    dbg.returnFromCall();
    expect([cpu.pc, cpu.sp]).toEqual([0xA00, 1]);
  });

  it('step line', () => {
    const { cpu, dbg } = harness({ 0x100: [0x99, 0xF7] });
    cpu.pc = 0x100;
    cpu.ram[0] = 0xA0;
    expect(dbg.stepLine())
      .toBe('0100  ANL P1,#$F7     A=00 R0=A0 R1=00 R2=00 R3=00 R4=00 R5=00 R6=00 R7=00 SP=0 ------- T=0');
  });
});

describe('8048 trace', () => {
  function run(trace: Mcs48Trace, cpu: Mcs48, steps: number): void {
    for (let i = 0; i < steps; i++) {
      if (trace.active) trace.before();
      cpu.step();
      if (trace.active) trace.after();
    }
  }
  const regs = (a: string, r: string, t: number): string =>
    `A=${a} R=${r} 00 00 00 00 00 00 SP=0 P1=FF P2=FF T=00 ------- C=${t}`;

  it('shows each instruction with what it touches, and folds an idle loop', () => {
    // 000 MOV R0,#$A0 · 002 MOV A,#$28 · 004 MOVX @R0,A · 005 JZ $000 · 007 JMP $007
    const { cpu, target } = harness({ 0: [0xB8, 0xA0, 0x23, 0x28, 0x90, 0xC6, 0x00, 0x04, 0x07] });
    const trace = new Mcs48Trace(target);
    trace.start('full');
    run(trace, cpu, 8);
    expect(trace.stop().split('\n')).toEqual([
      `0000  MOV R0,#$A0    ${regs('00', '00 00', 0)}`,
      `0002  MOV A,#$28     ${regs('00', 'A0 00', 2)}`,
      `0004  MOVX @R0,A     ${regs('28', 'A0 00', 4)}  28→(XA0)`,
      `0005  JZ $000        ${regs('28', 'A0 00', 6)}  --`,
      `0007  JMP $007       ${regs('28', 'A0 00', 8)}`,
      '      ... loops back to 0007 x3',
    ]);
  });

  it('marks the step that enters an interrupt, and which', () => {
    const { cpu, target } = harness({ 3: [0x93] }); // RETR
    const trace = new Mcs48Trace(target);
    cpu.intEnabled = true;
    cpu.timerIntEnabled = true;
    cpu.timerRequest = true;
    let low = true;
    cpu.intLow = () => low;
    cpu.step();
    trace.start('full');
    run(trace, cpu, 1);
    low = false;
    run(trace, cpu, 2);
    expect(trace.stop().split('\n').map(l => l.slice(0, 13).trim()))
      .toEqual(['0001  <INT>', '0003  RETR', '0001  <TIMER>']);
  });

  it('portio counts MOVX accesses and gives the callbacks back', () => {
    const { cpu, target } = harness({ 0: [0x90, 0x80] });
    cpu.ram[0] = 0xA3;
    cpu.a = 0x44;
    const { readExternal, writeExternal } = cpu;
    const trace = new Mcs48Trace(target, { ioLabel: a => (a === 0xA3 ? 'COLOUR' : '') });
    trace.start('portio');
    run(trace, cpu, 2);
    const out = trace.stop();
    expect(out).toMatch(/READ:\n {2}00A3 +1x {2}COLOUR from 0001 {2}vals 44/);
    expect(out).toMatch(/WRITE:\n {2}00A3 +1x {2}COLOUR from 0000 {2}vals 44/);
    expect(cpu.readExternal).toBe(readExternal);
    expect(cpu.writeExternal).toBe(writeExternal);
  });
});
