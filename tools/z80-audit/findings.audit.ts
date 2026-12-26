/**
 * One minimal test per audit finding. The core has since been fixed, so the
 * FINDING tests and the controls pass; the permanent versions are in
 * tests/cores/z80. The UNSETTLED test still fails, on purpose (REPORT.md).
 * Expected values come from the chip's netlist and the sources in REPORT.md,
 * never from our core.
 */
import { describe, expect, it } from 'vitest';
import { Z80 } from '@/cores/z80.ts';

function machine(at: number, ...code: number[]) {
  const cpu = new Z80();
  const mem = new Uint8Array(0x10000);
  const reads: number[] = [];
  mem.set(code, at);
  cpu.read8 = (a) => { reads.push(a); return mem[a & 0xFFFF]; };
  cpu.write8 = (a, v) => { mem[a & 0xFFFF] = v; };
  cpu.pc = at;
  cpu.sp = 0xC000;
  cpu.im = 1;
  return { cpu, mem, reads };
}

describe('1. INT after RETN/RETI', () => {
  // RETN to 0x9000 with INT held low. Memory at 0x9000 is NOPs.
  const returning = (op: number, iff1: boolean) => {
    const m = machine(0x8000, 0xED, op);
    m.mem.set([0x00, 0x90], 0xC000);
    m.cpu.iff1 = iff1;
    m.cpu.iff2 = true;
    m.cpu.step();
    return m.cpu;
  };

  it.each(['45', '4D', '55', '5D', '65', '6D', '75', '7D'])('FINDING: ED %s with IFF1=0, IFF2=1 lets one more instruction run first', (op) => {
    expect(returning(parseInt(op, 16), false).interrupt()).toBe(0);
  });

  it('control: INT is accepted after that one instruction', () => {
    const cpu = returning(0x45, false);
    cpu.step();
    expect(cpu.interrupt()).toBe(13);
  });

  it('control: with IFF1=IFF2=1, INT is accepted straight after RETN', () => {
    expect(returning(0x45, true).interrupt()).toBe(13);
  });
});

describe('2. NMI acknowledge', () => {
  it('FINDING: reads the opcode at PC and throws it away', () => {
    const { cpu, reads } = machine(0x8000, 0x3C);
    cpu.nmi();
    expect(reads).toEqual([0x8000]);
  });

  it('control: takes 11 T-states', () => {
    const { cpu } = machine(0x8000, 0x3C);
    const t = cpu.tStates;
    cpu.nmi();
    expect(cpu.tStates - t).toBe(11);
  });
});

describe('3. IM 0', () => {
  const acknowledge = (bus: number) => {
    const { cpu } = machine(0x8000);
    cpu.im = 0;
    cpu.iff1 = cpu.iff2 = true;
    cpu.a = 0x41;
    cpu.interruptWithVector(bus);
    return cpu;
  };

  it('FINDING: RST 10h (D7) on the bus goes to 0010h', () => {
    expect(acknowledge(0xD7).pc).toBe(0x0010);
  });

  it('FINDING: INC A (3C) on the bus increments A', () => {
    expect(acknowledge(0x3C).a).toBe(0x42);
  });

  it('control: an idle bus (FF) is RST 38h', () => {
    expect(acknowledge(0xFF).pc).toBe(0x0038);
  });
});

describe('4. NMI straight after EI', () => {
  it('UNSETTLED: the netlist leaves IFF2 clear, so RETN leaves interrupts off', () => {
    const { cpu } = machine(0x8000, 0xFB);
    cpu.step();
    cpu.nmi();
    expect(cpu.iff2).toBe(false);
  });
});

describe('5. Internal T-states', () => {
  it('FINDING: show I:R as it was during refresh, before R is stepped', () => {
    const { cpu } = machine(0x8000, 0x03); // INC BC: M1 plus 2 internal T-states
    const seen: number[] = [];
    cpu.contend = (a) => { seen.push(a); };
    cpu.i = 0x40;
    cpu.r = 0x10;
    cpu.step();
    expect(seen).toEqual([0x4010, 0x4010]);
  });
});

describe('6. Address width', () => {
  it('FINDING: POP at SP=FFFF reads its high byte from 0000h, not 10000h', () => {
    const { cpu, reads } = machine(0x8000, 0xC1);
    cpu.sp = 0xFFFF;
    cpu.step();
    expect(reads).toEqual([0x8000, 0xFFFF, 0x0000]);
  });
});
