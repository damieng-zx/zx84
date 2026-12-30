/**
 * Intel 8243 I/O expander: four 4-bit ports for an MCS-48 processor.
 *
 * The processor reaches it with MOVD, ORLD and ANLD, over P20 to P23 and its PROG
 * strobe. Ports are numbered 4 to 7, as in those instructions. A port drives its
 * pins from the first write to it until it is read, when it lets go of them again;
 * all four start out let go.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';
import { Mcs48Expander } from './mcs48.ts';

export class I8243 {
  private readonly latch = new Uint8Array(4);
  private readonly driving = new Uint8Array(4);

  /** What the circuit around it puts on a port's pins (1 = not pulled low). */
  readPins: (port: number) => number = () => 0x0F;
  /** The pins of a port may have changed. */
  onChange: (port: number) => void = () => {};

  /** Power-on. The chip has no reset pin. */
  reset(): void {
    this.latch.fill(0);
    this.driving.fill(0);
  }

  /** The levels on the pins of port 4 to 7. */
  pins(port: number): number {
    const i = port & 3;
    return this.driving[i] ? this.latch[i] : this.readPins(port) & 0x0F;
  }

  /** One transfer. Returns the nibble a read gets. */
  transfer(op: Mcs48Expander, port: number, val: number): number {
    const i = port & 3;
    if (op === Mcs48Expander.Read) {
      this.driving[i] = 0;
      this.onChange(port);
      return this.readPins(port) & 0x0F;
    }
    const nibble = val & 0x0F;
    this.latch[i] = op === Mcs48Expander.Or ? this.latch[i] | nibble
      : op === Mcs48Expander.And ? this.latch[i] & nibble : nibble;
    this.driving[i] = 1;
    this.onChange(port);
    return 0x0F;
  }

  saveState(w: StateSink): void { w.raw(this.latch); w.raw(this.driving); }
  loadState(r: StateSource): void { r.rawInto(this.latch); r.rawInto(this.driving); }
}
