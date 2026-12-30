/**
 * Tms9900MachineBase: the driver of a machine whose CPU is a TMS9900.
 *
 * As with the other family bases, the seams the debugger, the beam log and the
 * snapshot writer read through the driver are answered here, once, from the
 * machine's own `cpu` and `memory`.
 *
 * The TMS9900 has no stack. BaseMachine pairs an interrupt's entry with its
 * end by waiting for the stack pointer to rise above its value at entry, so
 * `stackPointer` answers with the number of workspace contexts entered, negated:
 * an entry lowers it by one and the matching RTWP raises it again.
 *
 * The core counts each bus cycle as it makes it, so accesses are stamped as
 * they happen. A machine wires its CPU's `onInterrupt` to `noteInterrupt`. The
 * frame loop, address decode and CPU bus hooks are the machine's own.
 */

import type { TMS9900 } from '@/cores/tms9900.ts';
import { tms9900ReturnAddress } from '@/debug/beam-log.ts';
import type { IMachineMemory } from '@/machines/machine.ts';
import { BaseMachine } from '@/machines/base-machine.ts';

export abstract class Tms9900MachineBase extends BaseMachine {
  abstract cpu: TMS9900;
  /** What the CPU sees: its 64K address space, hardware registers included. */
  abstract memory: IMachineMemory;

  override supportsBeamStops(): boolean { return true; }
  override supportsInterruptLog(): boolean { return true; }

  protected override cpuCycles(): number { return this.cpu.tStates; }
  protected override stackPointer(): number { return -this.cpu.contextDepth; }
  protected override cpuPc(): number { return this.cpu.pc; }
  /** The PC an interrupt saved, in R14 of the workspace it switched to. */
  protected override interruptedPc(): number {
    const memory = this.memory;
    return tms9900ReturnAddress(this.cpu.wp, (a) => memory.peekByte?.(a) ?? memory.readByte(a));
  }
  protected override interruptEntryPending(): boolean { return this.cpu.interruptPending(); }
}
