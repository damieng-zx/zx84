/** The Z80 PIO's two ports, as `chip_state` shows them (Zilog Z80 PIO Technical
 *  Manual). */

import { PIO_PORT_A, PIO_PORT_B, type Z80Pio } from '@/cores/z80-pio.ts';
import type { HexFormat } from './format.ts';

const MODES = ['output', 'input', 'bidirectional', 'bit control'];

/** `wiring`: what ports A and B are connected to. */
export function pioLines(pio: Z80Pio, hx: HexFormat, wiring: readonly [string, string]): string[] {
  return ([PIO_PORT_A, PIO_PORT_B] as const).map((port) => {
    const p = pio.debugState(port);
    const lines = p.mode === 3 ? `, inputs ${hx(p.direction)}` : '';
    return `port ${port === PIO_PORT_A ? 'A' : 'B'} (${wiring[port]})  mode ${p.mode} ${MODES[p.mode]}${lines}  output register ${hx(p.output)}` +
      `  lines read ${hx(pio.readData(port))}  vector ${hx(p.vector)}, interrupts ${p.interruptControl & 0x80 ? 'on (not modelled)' : 'off'}`;
  });
}
