/**
 * Texas Instruments TMS9901 programmable systems interface.
 *
 * The companion chip of the TMS9900 family: 15 maskable interrupt inputs, 16
 * input/output ports and a 14-bit interval timer, all reached one bit at a time
 * through 32 addresses of the CPU's CRU. Nine of its pins are both an interrupt
 * input and a port (INT7 is P15, INT8 is P14, and so on to INT15, which is P7).
 *
 * From the TMS 9901 Programmable Systems Interface data manual (July 1978):
 *
 *   bit 0       the control bit: 0 interrupt mode, 1 clock mode
 *   bits 1-15   interrupt mode: read the INT pins, write the interrupt masks
 *   bits 1-14   clock mode: read the clock read register, write the clock register
 *   bit 15      clock mode: read INTREQ, write 0 to reset the ports (RST2)
 *   bits 16-31  ports P0-P15: a write makes the port an output until a reset
 *
 * The timer counts down once every 64 clocks. When it reaches zero it reloads
 * and, unless the value it reloads is zero, asks for a level 3 interrupt; while
 * it is so enabled, the INT3 pin does not. Writing mask bit 3, with either
 * value, clears the request.
 *
 * UNVERIFIED (the manual does not settle them):
 *   - A value of N gives one interrupt every N counts. The manual's text says
 *     zero is "counted as any other decrementer state", but its own example has
 *     15,625 counts of 21.33 µs make 333.33 ms.
 *   - The clock read register also moves on when select lines above 15 pass by
 *     on the address bus in clock mode. That is left out: here it stands still
 *     until the control bit is cleared.
 *   - Loading zero stops the timer asking, and here also drops a request
 *     already made.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

/** Clocks to one count of the interval timer. */
const TIMER_PRESCALE = 64;
const TIMER_MASK = 0x3FFF;
/** The level the interval timer interrupts on. */
const TIMER_LEVEL = 3;
/** The first interrupt pin that is a port as well (INT7 is P15). */
const FIRST_SHARED = 7;

export class Tms9901 {
  /** The interrupt pins held low from outside: bit n for INTn (1-15). */
  lowPins: () => number = () => 0;
  /** The level on port pin 0-6 while it is an input. P7-P15 follow the INT pin
   *  they share. */
  portInput: (port: number) => number = () => 1;
  /** A port's level or direction may have changed. */
  onPorts: (() => void) | null = null;

  /** Interrupt masks: bit n for level n. */
  mask = 0;
  clockMode = false;
  /** Port output latches and directions (1 = output): bit n for Pn. */
  outputs = 0;
  directions = 0;

  /** The value the timer reloads. */
  clockRegister = 0;
  /** The timer itself. */
  decrementer = 0;
  /** What clock mode reads: the timer as clock mode was entered. */
  clockRead = 0;
  timerPending = false;
  private prescale = 0;

  /** RST1, the hardware reset. */
  reset(): void {
    this.mask = 0;
    this.clockMode = false;
    this.clockRegister = this.decrementer = this.clockRead = this.prescale = 0;
    this.timerPending = false;
    this.resetPorts();
  }

  private resetPorts(): void {
    this.outputs = this.directions = 0;
    this.onPorts?.();
  }

  /** Let `clocks` pass. */
  tick(clocks: number): void {
    this.prescale += clocks;
    while (this.prescale >= TIMER_PRESCALE) {
      this.prescale -= TIMER_PRESCALE;
      this.decrementer = (this.decrementer - 1) & TIMER_MASK;
      if (this.decrementer === 0) {
        this.decrementer = this.clockRegister;
        if (this.clockRegister !== 0) this.timerPending = true;
      }
      if (!this.clockMode) this.clockRead = this.decrementer;
    }
  }

  /** The interrupt pins that are low, the ones driven by the chip's own output
   *  ports included. */
  private pinsLow(): number {
    let low = this.lowPins();
    if (this.directions >> FIRST_SHARED !== 0) {
      for (let level = FIRST_SHARED; level <= 15; level++) {
        const port = 1 << (22 - level);
        if ((this.directions & port) === 0) continue;
        if ((this.outputs & port) === 0) low |= 1 << level;
        else low &= ~(1 << level);
      }
    }
    return low;
  }

  /** The levels asking for an interrupt and not masked: bit n for level n. */
  requests(): number {
    if (this.mask === 0) return 0;
    let low = this.pinsLow();
    if (this.clockRegister !== 0) {
      if (this.timerPending) low |= 1 << TIMER_LEVEL;
      else low &= ~(1 << TIMER_LEVEL);
    }
    return low & this.mask;
  }

  /** The INTREQ output, as true when it asks. */
  get interruptRequested(): boolean { return this.requests() !== 0; }

  /** The level on a port pin. */
  portLevel(port: number): number {
    if ((this.directions >> port) & 1) return (this.outputs >> port) & 1;
    return port < FIRST_SHARED ? this.portInput(port) & 1 : ((this.lowPins() >> (22 - port)) & 1) ^ 1;
  }

  read(bit: number): number {
    if (bit >= 16) return this.portLevel(bit - 16);
    if (bit === 0) return this.clockMode ? 1 : 0;
    if (!this.clockMode) return ((this.pinsLow() >> bit) & 1) ^ 1;
    if (bit === 15) return this.interruptRequested ? 1 : 0;
    return (this.clockRead >> (bit - 1)) & 1;
  }

  write(bit: number, value: number): void {
    const on = (value & 1) !== 0;
    if (bit >= 16) {
      const port = 1 << (bit - 16);
      this.directions |= port;
      this.outputs = on ? this.outputs | port : this.outputs & ~port;
      this.onPorts?.();
    } else if (bit === 0) {
      this.clockMode = on;
    } else if (!this.clockMode) {
      this.mask = on ? this.mask | (1 << bit) : this.mask & ~(1 << bit);
      if (bit === TIMER_LEVEL) this.timerPending = false;
    } else if (bit === 15) {
      if (!on) this.resetPorts();
    } else {
      this.writeClockBit(1 << (bit - 1), on);
    }
  }

  /** Each bit written restarts the timer from the register as it then stands. */
  private writeClockBit(bit: number, on: boolean): void {
    this.clockRegister = on ? this.clockRegister | bit : this.clockRegister & ~bit;
    this.decrementer = this.clockRegister;
    this.prescale = 0;
    if (this.clockRegister === 0) this.timerPending = false;
  }

  saveState(w: StateSink): void {
    w.u16(this.mask); w.bool(this.clockMode);
    w.u16(this.outputs); w.u16(this.directions);
    w.u16(this.clockRegister); w.u16(this.decrementer); w.u16(this.clockRead);
    w.bool(this.timerPending); w.f64(this.prescale);
  }

  /** Restore what `saveState` wrote, and tell the machine how the ports stand. */
  loadState(r: StateSource): void {
    this.mask = r.u16(); this.clockMode = r.bool();
    this.outputs = r.u16(); this.directions = r.u16();
    this.clockRegister = r.u16(); this.decrementer = r.u16(); this.clockRead = r.u16();
    this.timerPending = r.bool(); this.prescale = r.f64();
    this.onPorts?.();
  }
}
