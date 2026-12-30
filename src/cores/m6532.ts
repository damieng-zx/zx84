/**
 * MOS/Rockwell 6532 RIOT: 128 bytes of RAM, two 8-bit I/O ports and an
 * interval timer.
 *
 * Commodity silicon (the Atari 2600, Commodore's disk drives, pinball boards).
 * Every call that depends on time takes the cycle it falls on, and the timer is
 * brought up to it then, so an idle chip costs nothing.
 *
 * Registers, by address lines A4-A0 with the RAM select high:
 *
 *   A2 = 0             0 port A, 1 port A direction, 2 port B, 3 port B direction
 *   A2 = 1, write      A4 = 1: load the timer, A1-A0 the rate (1, 8, 64, 1024),
 *                              A3 the timer's interrupt enable
 *                      A4 = 0: PA7 edge detector, A0 the edge (1 = rising),
 *                              A1 its interrupt enable
 *   A2 = 1, read       A0 = 0: the timer, A3 its interrupt enable
 *                      A0 = 1: the interrupt flags, D7 timer and D6 PA7
 *
 * The timer (Rockwell R6532 data sheet): after a write of N at rate P it reads
 * N-1 on the next cycle and steps every P cycles. It passes zero N x P + 1
 * cycles after the write, which sets the flag; it then reads $FF and counts
 * every cycle for as long as the flag stays set. Reading or writing the timer
 * clears the flag, but for a read on the very cycle that sets it.
 *
 * The divider that makes the slow steps is restarted by a write and not by a
 * read, so a timer read after it expired goes back to its slow rate in step
 * with the original write.
 *
 * Port A reads its pins, so an output held low from outside reads low. Port B
 * reads its output register for the bits that are outputs.
 */

/** Cycles per step for each value of A1-A0. */
const RATES = [1, 8, 64, 1024] as const;

/** The slices of a machine's state writer and reader the chip needs: cores
 *  import nothing above them. */
interface StateSink {
  u8(v: number): void; u16(v: number): void; f64(v: number): void; bool(v: boolean): void;
  raw(b: ArrayLike<number>): void;
}
interface StateSource {
  u8(): number; u16(): number; f64(): number; bool(): boolean;
  rawInto(dst: Uint8Array): void;
}

export const RIOT_FLAG_TIMER = 0x80;
export const RIOT_FLAG_PA7 = 0x40;

export class M6532 {
  readonly ram = new Uint8Array(128);

  /** Port output registers and directions (1 = output). */
  ora = 0;
  ddra = 0;
  orb = 0;
  ddrb = 0;
  /** What is outside pulling on port B's pins; an open pin is high. */
  portBInput = 0xFF;
  private inputA = 0xFF;

  /** The timer's cycle clock: everything below is true at this cycle. */
  private now = 0;
  private count = 0;
  private rate = 1024;
  /** Cycles to the next slow step (1 to `rate`). */
  private untilStep = 1024;
  private timerFlag = false;
  /** The cycle that last set the timer flag. */
  private flagSetAt = -1;
  private timerIrqOn = false;

  private pa7Flag = false;
  private pa7Rising = false;
  private pa7IrqOn = false;

  /** The RES pin: ports to inputs, interrupts off. The timer and the RAM are
   *  not touched. */
  reset(): void {
    this.ora = this.ddra = this.orb = this.ddrb = 0;
    this.timerIrqOn = false;
    this.pa7IrqOn = false;
    this.pa7Rising = false;
    this.pa7Flag = false;
  }

  /** Switch the power off and on, with the cycle count starting again at `t`.
   *  The real timer and RAM come up with whatever they please; ours come up
   *  the same each time. */
  powerOn(t = 0): void {
    this.reset();
    this.ram.fill(0);
    this.now = t;
    this.count = 0;
    this.rate = this.untilStep = 1024;
    this.timerFlag = false;
    this.flagSetAt = -1;
  }

  // ── Timer ────────────────────────────────────────────────────────────────

  /** Bring the timer up to cycle `t`. */
  private advance(t: number): void {
    let n = t - this.now;
    if (n <= 0) return;
    while (n > 0) {
      if (this.timerFlag) {
        // Flat out until something clears the flag; the divider runs on.
        this.count = (this.count - n) & 0xFF;
        const left = (this.untilStep - n) % this.rate;
        this.untilStep = left > 0 ? left : left + this.rate;
        break;
      }
      if (n < this.untilStep) { this.untilStep -= n; break; }
      n -= this.untilStep;
      this.untilStep = this.rate;
      this.count = (this.count - 1) & 0xFF;
      if (this.count === 0xFF) {
        this.timerFlag = true;
        this.flagSetAt = t - n;
      }
    }
    this.now = t;
  }

  /** The timer at cycle `t`, with none of a read's effects. */
  timerAt(t: number): number { this.advance(t); return this.count; }
  /** Cycles per step while the flag is clear. */
  get timerRate(): number { return this.rate; }

  // ── Ports ────────────────────────────────────────────────────────────────

  /** The levels on port A's pins: low where an output or the outside pulls. */
  get portAPins(): number { return this.inputA & (this.ora | ~this.ddra) & 0xFF; }
  /** The levels port B drives or is given. */
  get portBPins(): number { return ((this.orb & this.ddrb) | (this.portBInput & ~this.ddrb)) & 0xFF; }

  /** What is outside pulling on port A's pins; an open pin is high. */
  get portAInput(): number { return this.inputA; }
  set portAInput(value: number) {
    const before = this.portAPins;
    this.inputA = value & 0xFF;
    this.watchPa7(before);
  }

  /** Set the PA7 flag if the pin has moved the way it is watched for. It works
   *  with interrupts off, and with PA7 as an output. */
  private watchPa7(before: number): void {
    const after = this.portAPins;
    if (((before ^ after) & 0x80) !== 0 && ((after & 0x80) !== 0) === this.pa7Rising) this.pa7Flag = true;
  }

  // ── Bus ──────────────────────────────────────────────────────────────────

  /** Read register `reg` (A4-A0) on cycle `t`. */
  read(reg: number, t: number): number {
    const value = this.peek(reg, t);
    if ((reg & 0x04) === 0) return value;
    if ((reg & 0x01) === 0) {
      this.timerIrqOn = (reg & 0x08) !== 0;
      if (this.flagSetAt !== t) this.timerFlag = false;
    } else {
      this.pa7Flag = false;
    }
    return value;
  }

  /** What `read` would answer, with none of its effects. */
  peek(reg: number, t: number): number {
    if ((reg & 0x04) === 0) {
      switch (reg & 0x03) {
        case 0: return this.portAPins;
        case 1: return this.ddra;
        case 2: return this.portBPins;
        default: return this.ddrb;
      }
    }
    this.advance(t);
    if ((reg & 0x01) === 0) return this.count;
    return (this.timerFlag ? RIOT_FLAG_TIMER : 0) | (this.pa7Flag ? RIOT_FLAG_PA7 : 0);
  }

  /** Write register `reg` (A4-A0) on cycle `t`. */
  write(reg: number, value: number, t: number): void {
    value &= 0xFF;
    if ((reg & 0x04) === 0) {
      const before = this.portAPins;
      switch (reg & 0x03) {
        case 0: this.ora = value; this.watchPa7(before); break;
        case 1: this.ddra = value; this.watchPa7(before); break;
        case 2: this.orb = value; break;
        default: this.ddrb = value; break;
      }
      return;
    }
    if ((reg & 0x10) === 0) {
      this.pa7Rising = (reg & 0x01) !== 0;
      this.pa7IrqOn = (reg & 0x02) !== 0;
      return;
    }
    this.advance(t);
    this.count = value;
    this.rate = RATES[reg & 0x03];
    this.untilStep = 1;
    this.timerFlag = false;
    this.flagSetAt = -1;
    this.timerIrqOn = (reg & 0x08) !== 0;
  }

  /** The interrupt output at cycle `t`, true when it is asserted (low). */
  irq(t: number): boolean {
    this.advance(t);
    return (this.timerFlag && this.timerIrqOn) || (this.pa7Flag && this.pa7IrqOn);
  }

  /** Everything the chip holds. What is on its pins is the machine's. */
  saveState(w: StateSink): void {
    w.raw(this.ram);
    w.u8(this.ora); w.u8(this.ddra); w.u8(this.orb); w.u8(this.ddrb);
    w.f64(this.now);
    w.u8(this.count); w.u16(this.rate); w.u16(this.untilStep);
    w.bool(this.timerFlag); w.f64(this.flagSetAt); w.bool(this.timerIrqOn);
    w.bool(this.pa7Flag); w.bool(this.pa7Rising); w.bool(this.pa7IrqOn);
  }

  loadState(r: StateSource): void {
    r.rawInto(this.ram);
    this.ora = r.u8(); this.ddra = r.u8(); this.orb = r.u8(); this.ddrb = r.u8();
    this.now = r.f64();
    this.count = r.u8(); this.rate = r.u16(); this.untilStep = r.u16();
    this.timerFlag = r.bool(); this.flagSetAt = r.f64(); this.timerIrqOn = r.bool();
    this.pa7Flag = r.bool(); this.pa7Rising = r.bool(); this.pa7IrqOn = r.bool();
  }
}
