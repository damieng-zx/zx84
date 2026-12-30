/**
 * Mcs48MachineBase: the driver of a machine whose CPU is an Intel 8048.
 *
 * The seams the debugger and the beam log read through the driver are answered
 * here, once, from the machine's own `cpu`. `cpu.tStates` counts machine
 * cycles as they start, so an access is stamped with its own cycle as it
 * happens (no `deferAccessStamps`).
 *
 * The 8048's stack is eight levels of its internal RAM and counts up. The
 * driver pairs an interrupt's entry with its end by a stack pointer that falls
 * on a push, so it is given the number of free levels.
 *
 * As with the other bases, the frame loop, address decode and CPU bus hooks
 * are the machine's own.
 */

import type { Mcs48 } from '@/cores/mcs48.ts';
import type { IMachineMemory } from '@/machines/machine.ts';
import { BaseMachine } from '@/machines/base-machine.ts';

export abstract class Mcs48MachineBase extends BaseMachine {
  abstract cpu: Mcs48;
  /** The CPU's separate memories laid out in one space, program memory at 0. */
  abstract memory: IMachineMemory;

  override supportsBeamStops(): boolean { return true; }
  override supportsInterruptLog(): boolean { return true; }

  protected override cpuCycles(): number { return this.cpu.tStates; }
  protected override stackPointer(): number { return 8 - this.cpu.sp; }
  protected override cpuPc(): number { return this.cpu.pc; }
  /** The PC an interrupt just taken stacked, in the level below SP. */
  protected override interruptedPc(): number {
    const { ram, sp } = this.cpu;
    const at = 8 + ((sp - 1) & 7) * 2;
    return ((ram[at + 1] & 0x0F) << 8) | ram[at];
  }
  protected override interruptEntryPending(): boolean { return this.cpu.interruptPending(); }
}
