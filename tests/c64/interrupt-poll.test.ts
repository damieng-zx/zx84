/**
 * When the 6510 takes an interrupt a chip raises part-way through an
 * instruction, and what a raster read on the same cycle finds.
 *
 * Back to the Future II waits for line 240 with
 *
 *     loop: CMP $D012      ; 4 cycles, reads on the 4th
 *           BNE loop       ; 3 cycles taken, 2 not
 *
 * while its own raster interrupt, on that very line, runs on into the next. It
 * gets out only if a read lands on the line before the interrupt is taken. The
 * NMOS 6502 polls on an instruction's last cycle but one, except that a taken
 * branch on the same page polls on its first cycle only. The line begins, and
 * the interrupt line goes low, on one of the loop's seven cycles:
 *
 *   CMP 1-3    seen by CMP's poll, but its read is on the new line: out
 *   CMP 4      the read is on the new line too: out
 *   BNE 1      seen by the branch's poll, before any read: goes on waiting
 *   BNE 2, 3   too late for the branch, so CMP runs and reads the line: out
 *
 * so six starting points in seven leave the loop on the first interrupt.
 */

import { describe, it, expect } from 'vitest';
import { C64Machine } from '@/machines/c64/c64-machine.ts';
import { Asm, OP } from '../snapshot/native-state-helpers.ts';

const NOP = 0xEA;
const BIT_ZP = 0x24;
const INC_ABS = 0xEE;

/** Interrupts taken when the loop, begun `delay` cycles later, was left (0:
 *  it has not been, after three frames). */
function interruptsAtExit(delay: number): number {
  const a = new Asm(0xC000);
  a.b(OP.SEI, OP.LDA_IMM, 0x2F, OP.STA_ZP, 0x00, OP.LDA_IMM, 0x35, OP.STA_ZP, 0x01);
  a.b(OP.LDA_IMM, 0x00, OP.STA_ZP, 0x02, OP.STA_ZP, 0x03);
  a.b(OP.LDA_IMM, 0x7F).abs(OP.STA_ABS, 0xDC0D).abs(OP.LDA_ABS, 0xDC0D);
  a.b(OP.LDA_IMM, 0x0B).abs(OP.STA_ABS, 0xD011);         // display off: no bad lines
  a.b(OP.LDA_IMM, 240).abs(OP.STA_ABS, 0xD012);
  a.b(OP.LDA_IMM, 0xFF).abs(OP.STA_ABS, 0xD019);
  a.b(OP.LDA_IMM, 0x01).abs(OP.STA_ABS, 0xD01A);
  if ((delay & 1) !== 0) a.b(BIT_ZP, 0x02);              // 3 cycles
  for (let k = (delay & 1) !== 0 ? 3 : 0; k < delay; k += 2) a.b(NOP);
  a.b(OP.LDA_IMM, 240, OP.CLI);
  a.label('loop').abs(0xCD, 0xD012).br(OP.BNE, 'loop');
  a.b(OP.LDA_ZP, 0x02, OP.STA_ZP, 0x03);
  a.label('stop').abs(OP.JMP, 'stop');
  a.label('irq').abs(INC_ABS, 0xD019).b(OP.INC_ZP, 0x02);
  for (let k = 0; k < 40; k++) a.b(NOP);                 // 80 cycles: past the line
  a.b(OP.RTI);

  const m = new C64Machine('c64', null);
  m.reset();
  m.memory.ram.set(a.assemble(), 0xC000);
  m.memory.ram[0xFFFE] = a.addr('irq') & 0xFF;
  m.memory.ram[0xFFFF] = a.addr('irq') >> 8;
  m.cpu.pc = 0xC000;
  for (let k = 0; k < 3; k++) m.tick();
  return m.memory.ram[3];
}

describe('C64 raster wait on the line its own interrupt is on', () => {
  it('is left at the first interrupt from six starting points in seven', () => {
    // (Delays from 3 up: one cycle cannot be padded.)
    const exits = [3, 4, 5, 6, 7, 8, 9].map(interruptsAtExit);
    expect(exits.filter((n) => n === 1), exits.join()).toHaveLength(6);
  });
});
