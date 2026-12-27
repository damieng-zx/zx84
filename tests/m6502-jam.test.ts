/**
 * The NMOS 6502's jam opcodes (JAM, also called KIL or HLT).
 *
 * Expectations come from the published descriptions of the undocumented
 * opcodes, not from the core: the twelve opcodes are those masswerk's "6502
 * Illegal Opcodes Demystified" and the C64-Wiki's JAM page both list; the
 * processor is trapped inside the instruction, registers and flags are left
 * alone, and only a reset gets it out; M. Steil's "How MOS 6502 Illegal Opcodes
 * really work" gives the reason interrupts are dead too: IRQ and NMI wait for
 * the current instruction to end, and this one never does. On the 65C02 the
 * same twelve are ordinary instructions (datasheet: `(zp)` addressing) or
 * two-byte NOPs.
 *
 * What time a jam opcode takes is not a hardware quantity (it never ends), so
 * the tests only ask that time goes on.
 */

import { describe, it, expect } from 'vitest';
import { M6502, FLAG_C, FLAG_I, FLAG_N, FLAG_U, FLAG_V } from '@/cores/m6502.ts';
import { M65C02, type M65C02Part } from '@/cores/m65c02.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

const JAMS = [0x02, 0x12, 0x22, 0x32, 0x42, 0x52, 0x62, 0x72, 0x92, 0xB2, 0xD2, 0xF2];
const hex = (op: number): string => `$${op.toString(16).toUpperCase().padStart(2, '0')}`;

/** A CPU at $0200 on `program`, with reset going to $0400, IRQ to $0500 and NMI
 *  to $0600, and memory full of NOPs. */
function rig(program: number[], cpu: M6502 = new M6502()) {
  const mem = new Uint8Array(0x10000).fill(0xEA);
  mem.set(program, 0x0200);
  mem.set([0x00, 0x06, 0x00, 0x04, 0x00, 0x05], 0xFFFA);
  const writes: number[] = [];
  cpu.read = (a) => mem[a];
  cpu.write = (a, v) => { writes.push(a); mem[a] = v; };
  cpu.pc = 0x0200;
  cpu.p = FLAG_U; // interrupts enabled
  return { cpu, mem, writes };
}

const registers = (c: M6502): number[] => [c.a, c.x, c.y, c.sp, c.p];

describe('m6502: jam opcodes', () => {
  it.each(JAMS.map((op) => [hex(op), op] as const))('%s stops the CPU where it is', (_name, op) => {
    const { cpu, writes } = rig([op, 0xA9, 0x99]); // JAM ; LDA #$99
    cpu.a = 0x12; cpu.x = 0x34; cpu.y = 0x56; cpu.sp = 0xE0;
    cpu.p = FLAG_U | FLAG_N | FLAG_V | FLAG_C;
    const before = registers(cpu);
    cpu.step();
    expect(cpu.jammed).toBe(true);
    const pc = cpu.pc;
    for (let i = 0; i < 100; i++) {
      const t = cpu.tStates;
      cpu.step();
      expect(cpu.tStates, 'time goes on').toBeGreaterThan(t);
    }
    expect(cpu.pc).toBe(pc);
    expect(registers(cpu)).toEqual(before);
    expect(writes).toEqual([]);
  });

  it('are the only opcodes that do', () => {
    const stopped: number[] = [];
    for (let op = 0; op < 256; op++) {
      const { cpu } = rig([op]);
      cpu.step();
      if (cpu.jammed) stopped.push(op);
    }
    expect(stopped).toEqual(JAMS);
  });

  it('leave pc on the opcode, across the top of memory too', () => {
    const { cpu, mem } = rig([]);
    mem[0xFFFF] = 0x02;
    cpu.pc = 0xFFFF;
    cpu.step();
    expect(cpu.pc).toBe(0xFFFF);
  });

  it('stay stopped when the byte at pc changes', () => {
    const { cpu, mem } = rig([0x02]);
    cpu.step();
    mem[0x0200] = 0xEA;
    cpu.step();
    cpu.step();
    expect(cpu.pc).toBe(0x0200);
  });

  it('take no IRQ and no NMI, however they arrive', () => {
    const { cpu, writes } = rig([0x02]);
    const taken: number[] = [];
    cpu.onInterrupt = (v) => taken.push(v);
    cpu.step();
    const pc = cpu.pc;
    cpu.setIRQ(true);
    cpu.step();
    cpu.nmi();
    expect(cpu.interruptPending(), 'the next step enters no interrupt').toBe(false);
    for (let i = 0; i < 10; i++) cpu.step();
    cpu.nmi();
    cpu.step();
    expect(cpu.pc).toBe(pc);
    expect(taken).toEqual([]);
    expect(writes, 'nothing was pushed').toEqual([]);
    expect(cpu.p & FLAG_I).toBe(0);
  });

  it('are not reached while an interrupt is due before them', () => {
    const { cpu } = rig([0x02]);
    cpu.nmi();
    cpu.step();
    expect(cpu.pc).toBe(0x0600);
    expect(cpu.jammed).toBe(false);
  });

  it.each(['NMI', 'IRQ'])('are reached before an %s that came after the poll of the instruction before them', (line) => {
    // An instruction polls on its last cycle but one. A line that a store's own
    // write (its last cycle) pulls low is seen one instruction later: by then
    // the jam opcode has been fetched, and it never ends.
    const { cpu, mem, writes } = rig([0x8D, 0x00, 0x03, 0x02]); // STA $0300 ; JAM
    cpu.write = (a, v) => {
      writes.push(a); mem[a] = v;
      if (line === 'NMI') cpu.nmi(true); else cpu.setIRQ(true, true);
    };
    for (let i = 0; i < 20; i++) cpu.step();
    expect(cpu.jammed).toBe(true);
    expect(cpu.pc).toBe(0x0203);
    expect(cpu.interruptPending()).toBe(false);
    expect(writes, 'only the store wrote: no interrupt pushed its frame').toEqual([0x0300]);
  });

  it('are left by a reset, with no interrupt left over', () => {
    const { cpu } = rig([0x02]);
    cpu.step();
    cpu.setIRQ(true);
    cpu.nmi();
    cpu.step();
    cpu.reset();
    expect(cpu.jammed).toBe(false);
    expect(cpu.pc).toBe(0x0400);
    expect(cpu.interruptPending()).toBe(false);
    cpu.step(); // NOP
    expect(cpu.pc).toBe(0x0401);
    cpu.nmi();  // and a new NMI is taken as usual
    cpu.step();
    expect(cpu.pc).toBe(0x0600);
  });
});

describe('m6502: a jam in a snapshot', () => {
  /** Save `cpu` with something after it in the stream, as a disk drive does. */
  function saved(cpu: M6502): Uint8Array {
    const w = new StateWriter();
    cpu.saveState(w);
    w.u8(0xA5);
    return w.finish();
  }

  it('is restored, and the restored CPU still needs a reset', () => {
    const { cpu } = rig([0x02]);
    cpu.step();
    const back = rig([0x02]).cpu;
    const r = new StateReader(saved(cpu));
    back.loadState(r);
    expect(r.u8(), 'what follows is read from the right place').toBe(0xA5);
    expect(back.jammed).toBe(true);
    expect(back.nmiLatched, 'no NMI is made up').toBe(false);
    back.step();
    expect(back.pc).toBe(0x0200);
    back.reset();
    expect(back.pc).toBe(0x0400);
  });

  it('is cleared by an older snapshot, whose layout is unchanged', () => {
    // a x y sp, pc, p, tStates (f64), then irq, nmi, I-lag, I-before as 0 or 1.
    const old = new StateWriter();
    old.u8(1); old.u8(2); old.u8(3); old.u8(0xF0); old.u16(0x0201); old.u8(FLAG_U);
    old.f64(1234);
    old.u8(0); old.u8(1); old.u8(1); old.u8(1);
    const { cpu } = rig([0x02]);
    cpu.step();
    const r = new StateReader(old.finish());
    cpu.loadState(r);
    expect(r.remaining).toBe(0);
    expect(cpu.jammed).toBe(false);
    expect(cpu.pc).toBe(0x0201);
    expect(cpu.nmiLatched, 'its latched NMI survives').toBe(true);
    cpu.step();
    expect(cpu.pc).toBe(0x0600);
  });

  it('keeps the I-flag lag of a CPU that is not jammed', () => {
    const { cpu } = rig([0x58, 0xEA]); // CLI ; NOP
    cpu.p = FLAG_U | FLAG_I;
    cpu.setIRQ(true);
    cpu.step();
    const back = rig([0x58, 0xEA]).cpu;
    back.loadState(new StateReader(saved(cpu)));
    expect(back.jammed).toBe(false);
    back.step();
    expect(back.pc, 'one more instruction before the IRQ').toBe(0x0202);
    back.step();
    expect(back.pc).toBe(0x0500);
  });
});

describe('m65c02: the NMOS jam opcodes', () => {
  // ORA AND EOR ADC STA LDA CMP SBC (zp) take 5 cycles; $02 $22 $42 $62 are
  // NOPs of 2 cycles. All are two bytes long.
  it.each((['g65sc02', 'r65c02', 'w65c02s'] as M65C02Part[]).flatMap((part) => JAMS.map((op) => [part, hex(op), op] as const)))(
    '%s runs %s as an instruction', (part, _name, op) => {
      const { cpu } = rig([op, 0x10], new M65C02(part));
      cpu.tStates = 0;
      cpu.step();
      expect(cpu.jammed).toBe(false);
      expect(cpu.pc).toBe(0x0202);
      expect(cpu.tStates).toBe([0x02, 0x22, 0x42, 0x62].includes(op) ? 2 : 5);
      cpu.nmi();
      cpu.step();
      expect(cpu.pc).toBe(0x0600);
    });
});
