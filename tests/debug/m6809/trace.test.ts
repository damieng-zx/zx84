/**
 * The shared 6809 trace engine (src/debug/m6809/trace.ts) against a bare
 * MC6809 core running a hand-assembled program. Registers and cycle counts are
 * worked out by hand from the MC6809 datasheet (LDA #: 2, LDX #: 3,
 * STA ,X+: 4+2, DECA: 2, Bcc: 3 taken or not, STA/LDA ext: 5, BRA: 3; IRQ
 * entry 19 with the whole state stacked, FIRQ 10 with CC and PC), not by
 * running the engine.
 */

import { describe, it, expect } from 'vitest';
import { MC6809 } from '@/cores/mc6809.ts';
import { M6809Trace } from '@/debug/m6809/trace.ts';
import { m6809ReturnAddress } from '@/debug/beam-log.ts';

/**
 *   1000  86 03     LDA #$03
 *   1002  8E 20 00  LDX #$2000
 *   1005  A7 80     STA ,X+
 *   1007  4A        DECA
 *   1008  26 FB     BNE $1005
 *   100A  B7 D0 00  STA $D000     (I/O)
 *   100D  B6 D0 01  LDA $D001     (I/O, reads 80)
 *   1010  20 FE     BRA $1010
 */
const PROGRAM = [0x86, 0x03, 0x8E, 0x20, 0x00, 0xA7, 0x80, 0x4A, 0x26, 0xFB,
  0xB7, 0xD0, 0x00, 0xB6, 0xD0, 0x01, 0x20, 0xFE];
const IO: [number, number] = [0xD000, 0xD0FF];

function harness() {
  const cpu = new MC6809();
  const mem = new Uint8Array(0x10000);
  mem.set(PROGRAM, 0x1000);
  let memoryIoReads = 0;
  const busRead = (a: number): number => ((a & 0xFF00) === 0xD000 ? 0x80 : mem[a & 0xFFFF]);
  const read = (a: number): number => busRead(a);
  const write = (a: number, v: number): void => { mem[a & 0xFFFF] = v & 0xFF; };
  cpu.read = read;
  cpu.write = write;
  cpu.pc = 0x1000;
  cpu.s = 0x0400;
  cpu.cc = 0x50;
  cpu.tStates = 0;
  const host = {
    cpu,
    memory: {
      readByte: (a: number) => {
        if ((a & 0xFF00) === 0xD000) memoryIoReads++;
        return busRead(a);
      },
    },
  };
  return { cpu, mem, host, read, write, ioReads: () => memoryIoReads };
}

function run(trace: M6809Trace, cpu: MC6809, steps: number): void {
  for (let i = 0; i < steps; i++) {
    if (trace.active) trace.before();
    cpu.step();
    if (trace.active) trace.after();
  }
}

const r = (a: string, x: string, cc: string, t: number, s = '0400') =>
  `A=${a} B=00 X=${x} Y=0000 U=0000 S=${s} DP=00 CC=${cc} T=${t}`;

describe('6809 trace — full mode', () => {
  it('logs address, disassembly, registers and cycles as each instruction starts', () => {
    const { cpu, host, ioReads } = harness();
    const trace = new M6809Trace(host, { io: [IO] });
    trace.start('full');
    run(trace, cpu, 14 + 9); // the program, then 9 more turns of BRA $1010
    expect(trace.stop().split('\n')).toEqual([
      `1000  LDA #$03           ${r('00', '0000', '50', 0)}`,
      `1002  LDX #$2000         ${r('03', '0000', '50', 2)}`,
      `1005  STA ,X+            ${r('03', '2000', '50', 5)}  03→(2000)`,
      `1007  DECA               ${r('03', '2001', '50', 11)}`,
      `1008  BNE $1005          ${r('02', '2001', '50', 13)}  taken`,
      `1005  STA ,X+            ${r('02', '2001', '50', 16)}  02→(2001)`,
      `1007  DECA               ${r('02', '2002', '50', 22)}`,
      `1008  BNE $1005          ${r('01', '2002', '50', 24)}  taken`,
      `1005  STA ,X+            ${r('01', '2002', '50', 27)}  01→(2002)`,
      `1007  DECA               ${r('01', '2003', '50', 33)}`,
      // DECA to zero sets Z, so BNE falls through.
      `1008  BNE $1005          ${r('00', '2003', '54', 35)}  --`,
      `100A  STA $D000          ${r('00', '2003', '54', 38)}  00→(D000)`,
      // An I/O register is never read by the trace without a side-effect-free peek.
      `100D  LDA $D001          ${r('00', '2003', '54', 43)}  (D001)`,
      // LDA of 80 sets N and clears Z.
      `1010  BRA $1010          ${r('80', '2003', '58', 48)}`,
      '      ... loops back to 1010 x9',
    ]);
    expect(ioReads()).toBe(0);
  });

  it('reads an I/O operand through the machine\'s peek when it has one', () => {
    const { cpu, mem, host } = harness();
    const peek = (a: number): number => ((a & 0xFF00) === 0xD000 ? 0x5A : mem[a & 0xFFFF]);
    cpu.pc = 0x100D;
    const trace = new M6809Trace({ cpu, memory: { ...host.memory, peekByte: peek } }, { io: [IO] });
    trace.start('full');
    run(trace, cpu, 1);
    expect(trace.stop()).toMatch(/^100D {2}LDA \$D001 .* {2}\(D001\)=5A$/);
  });

  it('resolves direct-page, 16-bit, indirect and jump operands', () => {
    const { cpu, mem, host } = harness();
    // 3000 DC 40       LDD <$40         (DP=$20 → $2040)
    // 3002 AE 9F 50 00 LDX [$5000]      (pointer $6000 → $1234 there)
    // 3006 6E A4       JMP ,Y
    mem.set([0xDC, 0x40, 0xAE, 0x9F, 0x50, 0x00, 0x6E, 0xA4], 0x3000);
    mem[0x2040] = 0xAB; mem[0x2041] = 0xCD;
    mem[0x5000] = 0x60; mem[0x5001] = 0x00;
    mem[0x6000] = 0x12; mem[0x6001] = 0x34;
    cpu.pc = 0x3000; cpu.dp = 0x20; cpu.y = 0x4321;
    const trace = new M6809Trace(host, { io: [IO] });
    trace.start('full');
    run(trace, cpu, 3);
    const lines = trace.stop().split('\n');
    expect(lines[0]).toMatch(/^3000 {2}LDD <\$40 .* {2}\(2040\)=ABCD$/);
    expect(lines[1]).toMatch(/^3002 {2}LDX \[\$5000\] .* {2}\(6000\)=1234$/);
    expect(lines[2]).toMatch(/^3006 {2}JMP ,Y .* {2}→4321$/);
  });

  it('marks an IRQ entry, which stacks the whole state', () => {
    const { cpu, mem, host } = harness();
    mem[0xFFF8] = 0x06; mem[0xFFF9] = 0x00; // IRQ vector $0600
    mem[0x0600] = 0x12; // NOP
    cpu.cc = 0x40; // F set, I clear
    cpu.setIRQ(true);
    const trace = new M6809Trace(host, { io: [IO] });
    trace.start('full');
    run(trace, cpu, 1);
    cpu.setIRQ(false);
    // The PC the entry stacked, found from the CC it stacked (E set).
    expect(m6809ReturnAddress(cpu.s, a => mem[a])).toBe(0x1000);
    run(trace, cpu, 1);
    const lines = trace.stop().split('\n');
    expect(lines[0]).toBe(`1000  <IRQ>              ${r('00', '0000', '40', 0)}`);
    // 12 bytes stacked (S 0400 → 03F4); E and I set.
    expect(lines[1]).toBe(`0600  NOP                ${r('00', '0000', 'D0', 19, '03F4')}`);
  });

  it('marks a FIRQ entry, which stacks CC and PC only', () => {
    const { cpu, mem, host } = harness();
    mem[0xFFF6] = 0x07; mem[0xFFF7] = 0x00; // FIRQ vector $0700
    mem[0x0700] = 0x12;
    cpu.cc = 0x10; // I set, F clear
    cpu.setFIRQ(true);
    const trace = new M6809Trace(host, { io: [IO] });
    trace.start('full');
    run(trace, cpu, 1);
    cpu.setFIRQ(false);
    expect(m6809ReturnAddress(cpu.s, a => mem[a])).toBe(0x1000);
    run(trace, cpu, 1);
    const lines = trace.stop().split('\n');
    expect(lines[0]).toBe(`1000  <FIRQ>             ${r('00', '0000', '10', 0)}`);
    // 3 bytes stacked (S 0400 → 03FD); E clear, I and F set.
    expect(lines[1]).toBe(`0700  NOP                ${r('00', '0000', '50', 10, '03FD')}`);
  });

  it('prints nothing for wait cycles in SYNC', () => {
    const { cpu, mem, host } = harness();
    mem.set([0x13, 0x12], 0x0800); // SYNC ; NOP
    cpu.pc = 0x0800;
    const trace = new M6809Trace(host, { io: [IO] });
    trace.start('full');
    run(trace, cpu, 6);
    expect(trace.stop().split('\n')).toEqual([`0800  SYNC               ${r('00', '0000', '50', 0)}`]);
  });
});

describe('6809 trace — portio mode', () => {
  it('tallies CPU accesses inside the I/O window only, by address', () => {
    const { cpu, host, read, write } = harness();
    const trace = new M6809Trace(host, { io: [IO], ioLabel: a => (a === 0xD000 ? 'TEST' : '') });
    trace.start('portio');
    run(trace, cpu, 16);
    expect(trace.stop()).toBe([
      '=== I/O Access Summary ===', '',
      'READ:', '  D001         1x         from 100D  vals 80', '',
      'WRITE:', '  D000         1x  TEST   from 100A  vals 00', '',
    ].join('\n'));
    expect(cpu.read).toBe(read);
    expect(cpu.write).toBe(write);
  });
});

describe('6809 trace — modes', () => {
  it('offers full and portio; zxtl (a Z80 layout) starts nothing', () => {
    const { host } = harness();
    const trace = new M6809Trace(host, { io: [IO] });
    expect(trace.supports('full')).toBe(true);
    expect(trace.supports('portio')).toBe(true);
    expect(trace.supports('zxtl')).toBe(false);
    trace.start('zxtl');
    expect(trace.active).toBe(false);
  });
});
