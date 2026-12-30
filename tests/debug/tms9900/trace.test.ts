/**
 * The TMS9900 trace engine against a bare core. Clocks are TI's: LI 12, DEC 10,
 * a jump 10 taken and 8 not, MOVB with a symbolic operand 14 + 8, SBO 12, an
 * interrupt entry 22.
 */

import { describe, it, expect } from 'vitest';
import { TMS9900 } from '@/cores/tms9900.ts';
import { Tms9900Trace } from '@/debug/tms9900/trace.ts';
import { tms9900ReturnAddress } from '@/debug/beam-log.ts';

/**
 *   1000  LI R1,>0002
 *   1004  DEC R1
 *   1006  JNE >1004
 *   1008  MOVB R1,@>8C00   (I/O)
 *   100C  SBO 2
 *   100E  JMP >100E
 */
const PROGRAM = [0x0201, 2, 0x0601, 0x16FE, 0xD801, 0x8C00, 0x1D02, 0x10FF];

function harness() {
  const cpu = new TMS9900();
  const mem = new Uint8Array(0x10000);
  PROGRAM.forEach((w, i) => { mem[0x1000 + i * 2] = w >> 8; mem[0x1001 + i * 2] = w & 0xFF; });
  const hooks = {
    readWord: (a: number): number => (mem[a] << 8) | mem[a + 1],
    writeWord: (a: number, v: number): void => { mem[a] = v >> 8; mem[a + 1] = v & 0xFF; },
    cruIn: (): number => 0,
    cruOut: (): void => {},
  };
  Object.assign(cpu, hooks);
  cpu.pc = 0x1000;
  cpu.wp = 0x2000;
  const trace = new Tms9900Trace({ cpu, memory: { peekByte: a => mem[a] } }, {
    io: [[0x8800, 0x9FFF]], cruLabel: b => (b === 2 ? 'VDPINT' : ''),
  });
  const run = (n: number): void => {
    for (let i = 0; i < n; i++) { if (trace.active) trace.before(); cpu.step(); if (trace.active) trace.after(); }
  };
  return { cpu, mem, trace, run, hooks };
}

describe('TMS9900 trace', () => {
  it('prints a line per instruction with the registers it names', () => {
    const { trace, run } = harness();
    trace.start('full');
    run(6);
    const lines = trace.stop().split('\n').map(l => l.replace(/ +/g, ' '));
    expect(lines).toEqual([
      '1000 LI R1,>0002 WP=2000 ST=0000 T=0 R1=0000',
      '1004 DEC R1 WP=2000 ST=C000 T=12 R1=0002',
      '1006 JNE >1004 WP=2000 ST=D000 T=22 taken',
      '1004 DEC R1 WP=2000 ST=D000 T=32 R1=0001',
      '1006 JNE >1004 WP=2000 ST=3000 T=42 --',
      '1008 MOVB R1,@>8C00 WP=2000 ST=3000 T=50 R1=0000',
    ]);
  });

  it('folds a loop that changes nothing', () => {
    const { trace, run } = harness();
    trace.start('full');
    run(20);
    expect(trace.stop()).toMatch(/loops back to 100E x\d+$/);
  });

  it('names an interrupt entry, whose return address is in the new R14', () => {
    const { cpu, mem, trace, run } = harness();
    mem.set([0x40, 0x00, 0x50, 0x00], 4);
    trace.start('full');
    cpu.st = 1;
    cpu.setInterrupt(1);
    run(1);
    expect(trace.stop()).toContain('<INT 1>');
    expect(tms9900ReturnAddress(cpu.wp, a => mem[a])).toBe(0x1000);
  });

  it('tallies memory-mapped and CRU accesses, then puts the hooks back', () => {
    const { cpu, trace, run, hooks } = harness();
    trace.start('portio');
    run(7);
    const out = trace.stop().replace(/ +/g, ' ');
    // MOVB reads the word at >8C00 before writing it.
    expect(out).toMatch(/READ:\n 8C00 1x from 1008/);
    expect(out).toMatch(/WRITE:\n 8C00 1x from 1008/);
    expect(out).toMatch(/OUT:\n 0002 1x VDPINT from 100C vals 01/);
    expect([cpu.readWord, cpu.writeWord, cpu.cruIn, cpu.cruOut])
      .toEqual([hooks.readWord, hooks.writeWord, hooks.cruIn, hooks.cruOut]);
  });
});
