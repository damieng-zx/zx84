/**
 * The 6522 VIA, as `chip_state` shows it (Rockwell R6522 data sheet): the
 * ports with their direction registers and pins, both timers, ACR, PCR, the
 * shift register, and the interrupt flags and enables. Free-running, T1
 * interrupts every latch + 2 cycles.
 */

import type { M6522 } from '@/cores/m6522.ts';
import type { HexFormat } from './format.ts';

/** What the board hangs on CA2, CA1, CB2 and CB1, in that order. */
export type ViaPinNames = readonly [ca2: string, ca1: string, cb2: string, cb1: string];

export interface ViaWiring {
  hex: HexFormat;
  /** The address of register 0 (ORB). */
  base: number;
  /** The VIA's clock (φ2), Hz. */
  clockHz: number;
  /** What ports A and B are wired to. */
  ports: readonly [a: string, b: string];
  pins: ViaPinNames;
  /** Board-specific lines printed after the ports. */
  notes?: readonly string[];
}

function flagNames(v: number, pins: ViaPinNames): string {
  const names = [`CA2 (${pins[0]})`, `CA1 (${pins[1]})`, 'SR', `CB2 (${pins[2]})`, `CB1 (${pins[3]})`, 'T2', 'T1'];
  const set = names.filter((_, i) => v & (1 << i));
  return set.length > 0 ? set.join(', ') : 'none';
}

/** A count of VIA cycles in µs. */
function micros(cycles: number, clockHz: number): string {
  const us = (cycles * 1e6) / clockHz;
  return `${Number.isInteger(us) ? us : us.toFixed(1)} µs`;
}

export function viaLines(via: M6522, w: ViaWiring): string[] {
  const hx = w.hex;
  const free = (via.acr & 0x40) !== 0;
  const period = via.t1Latch + 2;
  const every = free ? `, every ${micros(period, w.clockHz)} (${(w.clockHz / period).toFixed(2)} Hz)` : '';
  const pb7 = via.acr & 0x80 ? ', drives PB7' : '';
  const t2mode = via.acr & 0x20 ? 'counting PB6 pulses' : 'one-shot';
  return [
    `ORB ${hx(w.base, 4)} ${hx(via.orb)}  DDRB ${hx(via.ddrb)}  pins ${hx(via.peek(0))}  ${w.ports[1]}`,
    `ORA ${hx(w.base + 1, 4)} ${hx(via.ora)}  DDRA ${hx(via.ddra)}  pins ${hx(via.peek(1))}  ${w.ports[0]}`,
    ...(w.notes ?? []),
    `T1  counter ${hx(via.t1Counter, 4)}  latch ${hx(via.t1Latch, 4)}  ` +
      `${free ? 'free-running' : 'one-shot'}${via.t1Running ? '' : ', interrupt disarmed'}${every}${pb7}`,
    `T2  counter ${hx(via.t2Counter, 4)}  latch ${hx(via.t2Latch & 0xFF)}  ${t2mode}${via.t2Running ? '' : ', interrupt disarmed'}`,
    `ACR ${hx(via.acr)}  PCR ${hx(via.pcr)}  SR ${hx(via.sr)}`,
    `IFR ${hx(via.peek(13))}  ${flagNames(via.ifr & 0x7F, w.pins)}`,
    `IER ${hx(via.ier & 0x7F)}  ${flagNames(via.ier & 0x7F, w.pins)}`,
    via.irq ? 'IRQ asserted' : 'IRQ clear',
  ];
}
