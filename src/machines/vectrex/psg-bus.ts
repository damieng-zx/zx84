/**
 * The AY-3-8912 as the Vectrex wires it (plan §3.3).
 *
 * The PSG's data bus is VIA port A (shared with the DAC) and its bus-control
 * lines are VIA port B: PB4 = BDIR, PB3 = BC1.
 *
 *   BDIR BC1   effect
 *    0    0    inactive
 *    0    1    read the latched register onto port A
 *    1    0    write port A into the latched register
 *    1    1    latch port A as the register index
 *
 * The executive does each access as ORA, ORB (select), ORB (inactive), so a
 * transition into a state is what acts. The PSG's I/O port A (register 14) is
 * an input wired to the four buttons of each controller, active low:
 * bits 0-3 controller 1, bits 4-7 controller 2.
 */

import { AY3891x } from '@/cores/ay-3-8910.ts';
import type { M6522 } from '@/cores/m6522.ts';
import { VECTREX_CPU_CLOCK } from './constants.ts';

const BC1 = 0x08;
const BDIR = 0x10;
const REG_IO_A = 14;

export class VectrexPsg {
  readonly ay = new AY3891x(VECTREX_CPU_CLOCK, 48000, 'MONO');
  /** Button lines into the PSG's I/O port, active low (1 = released). */
  buttons = 0xFF;
  /** The same lines as the light pen leaves them. */
  pen = 0xFF;
  private bc1 = false;
  private bdir = false;
  private portA = 0xFF;

  /** A port B write: PB3/PB4 may have moved. `value` is ORB, `ddr` DDRB. */
  onPortBWrite(via: M6522, value: number, ddr: number): void {
    const pins = (value & ddr) | (~ddr & 0xFF);
    const bc1 = (pins & BC1) !== 0;
    const bdir = (pins & BDIR) !== 0;
    if (bc1 === this.bc1 && bdir === this.bdir) return;
    this.bc1 = bc1;
    this.bdir = bdir;
    this.act(via);
  }

  /** A port A write: the data or index byte on the shared bus. */
  onPortAWrite(via: M6522, value: number): void {
    this.portA = value & 0xFF;
    if (this.bdir) this.act(via);
  }

  private act(via: M6522): void {
    if (this.bdir && this.bc1) this.ay.selectRegister(this.portA);
    else if (this.bdir) this.ay.writeRegister(this.ay.selectedReg, this.portA);
    else if (this.bc1) via.portAInput = this.readSelected();
  }

  /** The button lines as the port sees them. */
  get buttonLines(): number { return this.buttons & this.pen & 0xFF; }

  /** The selected register as the PSG drives it onto the bus. */
  readSelected(): number {
    const reg = this.ay.selectedReg;
    return reg === REG_IO_A ? this.buttonLines : this.ay.readRegister(reg) & 0xFF;
  }

  /** A sound is being made: any channel has a non-zero volume. */
  get sounding(): boolean {
    const regs = this.ay.getRegisters();
    return (regs[8] & 0x1F) !== 0 || (regs[9] & 0x1F) !== 0 || (regs[10] & 0x1F) !== 0;
  }

  reset(): void {
    this.ay.reset();
    this.bc1 = this.bdir = false;
    this.portA = 0xFF;
  }
}
