/**
 * Tms9900DebugService against a bare TMS9900 core and flat memory. Programs
 * are assembled by hand; expected addresses follow from where they are placed.
 */

import { describe, it, expect } from 'vitest';
import { TMS9900, ST_C, ST_EQ } from '@/cores/tms9900.ts';
import { Tms9900DebugService, tms9900Cpu, stString, type Tms9900DebugTarget } from '@/debug/tms9900/service.ts';
import type { Machine } from '@/machines/machine.ts';

const WP = 0x2000;

function harness(program: Record<number, number[]> = {}) {
  const cpu = new TMS9900();
  const mem = new Uint8Array(0x10000);
  const put = (a: number, v: number): void => { mem[a] = v >> 8; mem[a + 1] = v & 0xFF; };
  const get = (a: number): number => (mem[a] << 8) | mem[a + 1];
  for (const [at, words] of Object.entries(program)) words.forEach((w, i) => put(Number(at) + i * 2, w));
  const cru = new Uint8Array(4096);
  cpu.readWord = get;
  cpu.writeWord = put;
  cpu.cruIn = b => cru[b];
  cpu.cruOut = (b, v) => { cru[b] = v; };
  cpu.pc = 0x1000;
  cpu.wp = WP;
  const target = {
    cpu,
    descriptor: { cpuFamily: 'tms9900' },
    memory: {
      readByte: (a: number) => mem[a], writeByte: (a: number, v: number) => { mem[a] = v; },
      snapshot: () => mem.slice(),
    },
    breakpoints: new Set<number>(),
  } as unknown as Tms9900DebugTarget;
  return { cpu, get, put, cru, dbg: new Tms9900DebugService(target), target };
}

describe('registers', () => {
  it('reads R0-R15 from the workspace', () => {
    const { cpu, put, dbg } = harness();
    put(WP, 0x1111); put(WP + 30, 0xFFFF);
    cpu.st = ST_EQ | ST_C | 2;
    const snap = dbg.regs();
    expect(snap.regs.map(r => r.name).slice(0, 4)).toEqual(['PC', 'WP', 'ST', 'R0']);
    expect(snap.regs).toHaveLength(19);
    expect([dbg.getReg('r0'), dbg.getReg('R15'), dbg.getReg('R16'), dbg.getReg('A')]).toEqual([0x1111, 0xFFFF, null, null]);
    expect(snap.flags.filter(f => f.set).map(f => f.name)).toEqual(['EQ', 'C']);
    expect([snap.im, snap.iff1]).toEqual([2, true]);
    expect(stString(cpu.st)).toBe('--EC---');
  });

  it('writes a register to memory and keeps PC and WP even', () => {
    const { cpu, get, dbg } = harness();
    expect(dbg.setReg('R11', 0xBEEF)).toBe(true);
    expect(get(WP + 22)).toBe(0xBEEF);
    dbg.setReg('PC', 0x1235); dbg.setReg('WP', 0x8301);
    expect([cpu.pc, cpu.wp]).toEqual([0x1234, 0x8300]);
    expect(dbg.setReg('R16', 0)).toBe(false);
  });

  it('offers the CRU as ports by bit number', () => {
    const { cru, dbg } = harness();
    dbg.ports.out(0x12, 0xFF);
    expect([cru[0x12], dbg.ports.in(0x12), dbg.ports.in(0x13)]).toEqual([1, 1, 0]);
  });

  it('gives the CPU only to its own family', () => {
    const { cpu, target } = harness();
    expect(tms9900Cpu(target)).toBe(cpu);
    expect(tms9900Cpu({ descriptor: { cpuFamily: 'z80' } } as unknown as Machine)).toBeNull();
  });
});

describe('stepping', () => {
  it('steps over a BL, and into it when asked', () => {
    // BL @>3000 / there: INC R1, B *R11
    const program = { 0x1000: [0x06A0, 0x3000, 0x1000], 0x3000: [0x0581, 0x045B] };
    const over = harness(program);
    over.dbg.stepOver();
    expect([over.cpu.pc, over.get(WP + 2)]).toEqual([0x1004, 1]);
    const into = harness(program);
    into.dbg.stepInto();
    expect(into.cpu.pc).toBe(0x3000);
  });

  it('steps over a BL whose routine skips the data after the call', () => {
    // BL @>3000, DATA >0007 / there: MOV *R11+,R1, B *R11
    const h = harness({ 0x1000: [0x06A0, 0x3000, 7, 0x1000], 0x3000: [0xC07B, 0x045B] });
    h.dbg.stepOver();
    expect([h.cpu.pc, h.get(WP + 2)]).toEqual([0x1006, 7]);
  });

  it('steps over a BLWP that itself uses BLWP', () => {
    const h = harness({
      0x1000: [0x0420, 0x3000], 0x3000: [0x4000, 0x5000],
      0x5000: [0x0420, 0x3004, 0x0380], 0x3004: [0x4100, 0x5100], 0x5100: [0x0380],
    });
    h.dbg.stepOver();
    expect([h.cpu.pc, h.cpu.wp]).toEqual([0x1004, WP]);
  });

  it('steps out of a BL routine past a nested BLWP', () => {
    const h = harness({
      0x1000: [0x06A0, 0x3000], 0x3000: [0x0420, 0x3100, 0x045B],
      0x3100: [0x4000, 0x5000], 0x5000: [0x0380],
    });
    h.dbg.stepInto();
    h.dbg.stepOut();
    expect([h.cpu.pc, h.cpu.wp]).toEqual([0x1004, WP]);
  });

  it('steps out of a BLWP routine', () => {
    const h = harness({ 0x1000: [0x0420, 0x3000], 0x3000: [0x4000, 0x5000], 0x5000: [0x1000, 0x0380] });
    h.dbg.stepInto();
    h.dbg.stepOut();
    expect([h.cpu.pc, h.cpu.wp]).toEqual([0x1004, WP]);
  });
});

describe('returns', () => {
  it('lists R11, then each caller\'s R14 and R11', () => {
    const h = harness({ 0x1000: [0x0420, 0x3000], 0x3000: [0x4000, 0x5000] });
    h.put(WP + 22, 0xAAAA); h.put(0x4000 + 22, 0xBBBA);
    h.dbg.stepInto();
    expect(h.dbg.returnStack(5)).toEqual([0xBBBA, 0x1004, 0xAAAA]);
    expect(h.dbg.returnStack(2)).toEqual([0xBBBA, 0x1004]);
  });

  it('returns from a BL through R11 and from a BLWP through R13-R15', () => {
    const bl = harness({ 0x1000: [0x06A0, 0x3000] });
    bl.dbg.stepInto();
    bl.dbg.returnFromCall();
    expect([bl.cpu.pc, bl.cpu.wp]).toEqual([0x1004, WP]);
    const blwp = harness({ 0x1000: [0x0420, 0x3000], 0x3000: [0x4000, 0x5000] });
    blwp.cpu.st = ST_C | 2;
    blwp.dbg.stepInto();
    blwp.cpu.st = 0;
    blwp.dbg.returnFromCall();
    expect([blwp.cpu.pc, blwp.cpu.wp, blwp.cpu.st, blwp.cpu.contextDepth]).toEqual([0x1004, WP, ST_C | 2, 0]);
  });
});
