/**
 * MOS 6523 TIA (Tri-port Interface Adapter), after the MPS 6523 data sheet.
 *
 * Three 8-bit ports and nothing else: no timers, no interrupts, no handshake.
 * Six registers sit at the three register-select lines:
 *
 *   0 PRA   1 PRB   2 PRC     a write sets the port's output latch, a read
 *                             gives the level on the pins
 *   3 DDRA  4 DDRB  5 DDRC    a set bit makes that pin an output
 *   6, 7                      not used
 *
 * /RES clears all six, which makes every pin an input. The only thing it is
 * known to have been fitted in is the 1551 disk drive, one in the drive and one
 * in the paddle that plugs into the computer, which is why it lives in this
 * folder and not among the commodity chips.
 *
 * Both chips' lines have pull-up resistors, so a pin nobody drives is high and
 * a line either end pulls low is low: that is how `out` and `pins` are worked out.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

export const PORT_A = 0;
export const PORT_B = 1;
export const PORT_C = 2;
export type TiaPort = 0 | 1 | 2;

export class Mos6523 {
  /** The output latches and direction registers, ports A to C. */
  readonly pr = new Uint8Array(3);
  readonly ddr = new Uint8Array(3);
  /** What the board puts on each port's pins (a set bit is high or floating). */
  readonly input = new Uint8Array([0xFF, 0xFF, 0xFF]);

  /** /RES. The pins' levels are the board's and stay. */
  reset(): void {
    this.pr.fill(0);
    this.ddr.fill(0);
  }

  /** What this chip puts on a port: its latch where it drives, high elsewhere. */
  out(port: TiaPort): number { return (this.pr[port] | ~this.ddr[port]) & 0xFF; }

  /** The level on a port's pins. */
  pins(port: TiaPort): number { return this.out(port) & this.input[port]; }

  read(reg: number): number {
    reg &= 7;
    if (reg < 3) return this.pins(reg as TiaPort);
    return reg < 6 ? this.ddr[reg - 3] : 0xFF;
  }

  write(reg: number, value: number): void {
    reg &= 7;
    if (reg < 3) this.pr[reg] = value;
    else if (reg < 6) this.ddr[reg - 3] = value;
  }

  saveState(w: StateSink): void { w.raw(this.pr); w.raw(this.ddr); w.raw(this.input); }
  loadState(r: StateSource): void { r.rawInto(this.pr); r.rawInto(this.ddr); r.rawInto(this.input); }
}
