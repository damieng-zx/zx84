/** The MC6846, as `chip_state` shows it (Motorola data sheet): the port and its
 *  control lines, the timer with its mode, and the interrupt flags. */

import type { MC6846 } from '@/cores/mc6846.ts';
import type { HexFormat } from './format.ts';

/** Bits 3, 4 and 5 of the timer control register, in that order of weight. */
const MODES = [
  'continuous, a latch write restarts it', 'frequency comparison, short periods',
  'continuous', 'pulse width comparison, short pulses',
  'cascaded single-shot', 'frequency comparison, long periods',
  'single-shot', 'pulse width comparison, long pulses',
];

export interface Mc6846Wiring {
  hex: HexFormat;
  /** The address of register 0. */
  base: number;
  /** What the port, CP1, CP2 and the timer output are wired to. */
  port: string;
  lines: readonly [cp1: string, cp2: string, cto: string];
}

export function mc6846Lines(c: MC6846, w: Mc6846Wiring): string[] {
  const hx = w.hex;
  const status = c.peek(0);
  const flags = [[1, 'timer'], [2, `CP1 (${w.lines[0]})`], [4, `CP2 (${w.lines[1]})`]] as const;
  const set = flags.filter(([bit]) => status & bit).map(([, name]) => name);
  const divide = c.tcr & 4 ? 8 : 1;
  return [
    `PDR ${hx(w.base + 3, 4)} ${hx(c.pdr)}  DDR ${hx(c.ddr)}  pins ${hx(c.pins)}  ${w.port}`,
    `PCR ${hx(w.base + 1, 4)} ${hx(c.pcr)}${c.pcr & 0x80 ? '  port held in reset' : ''}  CP2 (${w.lines[1]}) ${c.cp2Level ? 'high' : 'low'}`,
    `TCR ${hx(w.base + 5, 4)} ${hx(c.tcr)}  ${MODES[(c.tcr >> 3) & 7]}, ${c.tcr & 2 ? 'E clock' : 'external clock'}` +
      `${divide > 1 ? ' / 8' : ''}${c.tcr & 1 ? ', held in reset' : ''}`,
    `Timer ${hx(w.base + 6, 4)} counter ${hx(c.counter, 4)}  latch ${hx(c.latch, 4)}, ` +
      `every ${(c.latch + 1) * divide} clocks  CTO (${w.lines[2]}) ${c.cto ? 'high' : 'low'}`,
    `CSR ${hx(w.base, 4)} ${hx(status)}  ${set.length > 0 ? set.join(', ') : 'no flags'}`,
    c.irq ? 'IRQ asserted' : 'IRQ clear',
  ];
}
