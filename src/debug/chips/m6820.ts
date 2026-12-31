/**
 * The 6820/6821 PIA (Motorola MC6821 data sheet): per port a data direction
 * register and an output register sharing one address, picked by control bit
 * 2; control bits 0-1 set C1's interrupt enable and active edge, bits 3-5
 * C2's mode, bits 6 and 7 are the C2 and C1 interrupt flags.
 */

import type { M6820 } from '@/cores/m6820.ts';
import type { HexFormat } from './format.ts';

export interface PiaWiring {
  hex: HexFormat;
  /** The address of port A's data register; the others follow at base+1..3. */
  base: number;
  /** The address of port B's data register, on a board that crosses the register
   *  selects (data A, data B, control A, control B). */
  portB?: number;
  /** What ports A and B are wired to. */
  ports: readonly [a: string, b: string];
  /** What is on CA1, CA2, CB1 and CB2. */
  lines?: readonly [ca1: string, ca2: string, cb1: string, cb2: string];
}

function c2Mode(cr: number): string {
  if ((cr & 0x20) === 0) return `C2 input, ${cr & 0x10 ? 'rising' : 'falling'} edge, interrupt ${cr & 0x08 ? 'on' : 'off'}`;
  switch ((cr >> 3) & 3) {
    case 0: return 'C2 handshake output';
    case 1: return 'C2 pulse output';
    case 2: return 'C2 output low';
    default: return 'C2 output high';
  }
}

function portLines(name: string, base: number, or: number, ddr: number, pins: number, cr: number,
  use: string, c1: string, c2: string, irq: boolean, hx: HexFormat): string[] {
  const flags = [cr & 0x80 ? `C1 (${c1})` : '', cr & 0x40 ? `C2 (${c2})` : ''].filter(Boolean).join(', ') || 'none';
  return [
    `port ${name} ${hx(base, 4)}  OR ${hx(or)}  DDR ${hx(ddr)}  pins ${hx(pins)}  ${use}`,
    `  CR ${hx(cr)}  ${cr & 0x04 ? 'data register selected' : 'DDR selected'}; ` +
      `C1 (${c1}) ${cr & 0x02 ? 'rising' : 'falling'} edge, interrupt ${cr & 0x01 ? 'on' : 'off'}; ${c2Mode(cr)} (${c2})`,
    `  flags ${flags}; IRQ${name} ${irq ? 'asserted' : 'clear'}`,
  ];
}

export function piaLines(p: M6820, w: PiaWiring): string[] {
  const l = w.lines ?? ['CA1', 'CA2', 'CB1', 'CB2'];
  return [
    ...portLines('A', w.base, p.ora, p.ddra, p.portValue(0), p.cra, w.ports[0], l[0], l[1], p.irqA, w.hex),
    ...portLines('B', w.portB ?? w.base + 2, p.orb, p.ddrb, p.portValue(1), p.crb, w.ports[1], l[2], l[3], p.irqB, w.hex),
  ];
}
