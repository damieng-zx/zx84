/**
 * M6809MachineBase: the driver of a machine whose CPU is a Motorola 6809.
 *
 * Every 6809 machine extends this rather than BaseMachine itself. The seams
 * the debugger, the beam log and the snapshot writer read through the driver
 * are answered here, once, from the machine's own `cpu` and `memory`: the
 * cycle counter, the stack pointer, the pc, the return address an interrupt
 * pushed, and whether the next step enters an interrupt.
 *
 * The MC6809 core counts each bus cycle as it makes it, so `cpu.tStates`
 * inside a bus hook is already that access's cycle. Accesses are stamped as
 * they happen (no `deferAccessStamps`, unlike the 6502).
 *
 * A machine wires its CPU's `onInterrupt` to `noteInterrupt` for the
 * interrupt log (NMI is vector $FFFC). As with the other bases, the frame
 * loop, address decode and CPU bus hooks are the machine's own.
 */

import type { MC6809 } from '@/cores/mc6809.ts';
import { m6809ReturnAddress } from '@/debug/beam-log.ts';
import type { IMachineMemory } from '@/machines/machine.ts';
import { BaseMachine } from '@/machines/base-machine.ts';

export abstract class M6809MachineBase extends BaseMachine {
  abstract cpu: MC6809;
  /** What the CPU sees: its 64K address space, hardware registers included. */
  abstract memory: IMachineMemory;

  override supportsBeamStops(): boolean { return true; }
  override supportsInterruptLog(): boolean { return true; }

  protected override cpuCycles(): number { return this.cpu.tStates; }
  /** The hardware stack pointer S (U is a user stack the CPU never uses for
   *  interrupts or calls). */
  protected override stackPointer(): number { return this.cpu.s; }
  protected override cpuPc(): number { return this.cpu.pc; }
  /** The PC an interrupt stacked: at S+10 for a full frame, S+1 for FIRQ's.
   *  Read through the side-effect-free `peekByte` where the memory has one. */
  protected override interruptedPc(): number {
    const memory = this.memory;
    return m6809ReturnAddress(this.cpu.s, (a) => memory.peekByte?.(a) ?? memory.readByte(a));
  }
  protected override interruptEntryPending(): boolean { return this.cpu.interruptPending(); }
}
