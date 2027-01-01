import type { Z80 } from './core.ts';

/**
 * Advance n internal cycles at the same address. Unless the board rules
 * out contention, each T-state gets its own opportunity to insert waits.
 */
export function contendN(cpu: Z80, addr: number, n: number): void {
  // The address stays on the bus for all n cycles. A zero delay on the
  // first cycle alone is insufficient: the beam can enter a contention window.
  if (!cpu.accurateTiming || cpu.canSkipContention?.(addr)) {
    cpu.tStates += n;
    return;
  }
  for (let i = 0; i < n; i++) {
    cpu.contend(addr);
    cpu.tStates += 1;
  }
}
