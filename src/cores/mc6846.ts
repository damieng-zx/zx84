/**
 * Motorola MC6846 ROM-I/O-Timer: an 8-bit port with two control lines and a
 * 16-bit timer. Written from Motorola's data sheet (Microprocessors Data Manual,
 * 1981, pages 4-480 to 4-496). The chip's 2K mask ROM belongs to the board that
 * orders it, so it is not here.
 *
 * Registers:
 *
 *   0, 4  composite status (read only): bit 7 any enabled interrupt, bit 2 CP2,
 *         bit 1 CP1, bit 0 timer
 *   1     peripheral control
 *   2     data direction (1 = output)
 *   3     peripheral data
 *   5     timer control
 *   6, 7  timer, high byte first: the latch when written, the counter when read
 *
 * Peripheral control: bit 0 CP1 interrupt enable, bit 1 CP1 active edge
 * (1 = rising), bit 2 latch the inputs on CP1, bits 5-3 CP2 (as on a PIA), bit 7
 * holds the port in reset.
 *
 * Timer control: bit 0 holds the timer in reset, bit 1 clock (1 = E, 0 = the CTC
 * pin), bit 2 divide by 8, bits 5-3 mode, bit 6 interrupt enable, bit 7 output
 * enable. The timer counts its latch N down to 0 and reloads on the next clock:
 * a time-out every N + 1 clocks.
 *
 * An interrupt flag clears only when its register is used after the status
 * register was read with the flag set, so one that arrives in between is not lost.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

const FLAG_TIMER = 1, FLAG_CP1 = 2, FLAG_CP2 = 4;

const PCR_CP1_ENABLE = 0x01, PCR_CP1_RISING = 0x02, PCR_LATCH = 0x04;
/** CP2 as an input: interrupt enable, rising edge. As an output: its level or
 *  kind of handshake, and "programmable". */
const PCR_CP2_3 = 0x08, PCR_CP2_4 = 0x10, PCR_CP2_OUTPUT = 0x20;
const PCR_RESET = 0x80;

const TCR_RESET = 0x01, TCR_CLOCK_E = 0x02, TCR_PRESCALE = 0x04;
/** The mode bits. With bit 3 the timer compares itself with the gate input. */
const TCR_COMPARE = 0x08, TCR_4 = 0x10, TCR_5 = 0x20;
const TCR_IRQ_ENABLE = 0x40, TCR_OUTPUT = 0x80;

/** Where a normal single-shot's output is: low for one clock, high, then low. */
const SHOT_START = 0, SHOT_HIGH = 1, SHOT_DONE = 2;

export class MC6846 {
  pcr = PCR_RESET;
  ddr = 0;
  /** The output register: what the port drives where `ddr` is 1. */
  pdr = 0;
  tcr = TCR_RESET;
  latch = 0xFFFF;
  counter = 0xFFFF;

  /** Levels the outside world drives on the port's pins. */
  portInput = 0xFF;

  private flags = 0;
  /** Flags the CPU has seen set in the status register since they last rose. */
  private seen = 0;
  private msbBuffer = 0xFF;
  private prescale = 0;
  private out = false;
  private shot = SHOT_START;
  /** Compare modes: the counter is enabled, and it has timed out since. */
  private comparing = false;
  private timedOut = false;

  private cp1 = false;
  private cp2 = false;
  private cp2Pulse = false;
  private gate = false;
  private latched = false;
  private latchedPins = 0;

  /** The RESET pin. */
  reset(): void {
    this.pcr = PCR_RESET;
    this.ddr = this.pdr = 0;
    this.tcr = TCR_RESET;
    this.latch = 0xFFFF;
    this.msbBuffer = 0xFF;
    this.flags = this.seen = 0;
    this.latched = false;
    this.cp2Pulse = false;
    this.presetTimer();
  }

  // ── Pins ────────────────────────────────────────────────────────────────

  /** The port's pins: outputs from the register, inputs from outside. */
  get pins(): number { return (this.pdr & this.ddr) | (this.portInput & ~this.ddr & 0xFF); }

  /** The interrupt output, which is also bit 7 of the status register. */
  get irq(): boolean {
    const { flags, pcr } = this;
    return ((flags & FLAG_TIMER) !== 0 && (this.tcr & TCR_IRQ_ENABLE) !== 0)
      || ((flags & FLAG_CP1) !== 0 && (pcr & PCR_CP1_ENABLE) !== 0)
      || ((flags & FLAG_CP2) !== 0 && (pcr & PCR_CP2_3) !== 0);
  }

  /** The level of CP2, whichever side drives it. */
  get cp2Level(): boolean {
    const { pcr } = this;
    if ((pcr & PCR_CP2_OUTPUT) === 0) return this.cp2;
    if (pcr & PCR_CP2_4) return (pcr & PCR_CP2_3) !== 0;
    return pcr & PCR_CP2_3 ? !this.cp2Pulse : (this.flags & FLAG_CP1) !== 0;
  }

  /** The timer output, CTO. */
  get cto(): boolean {
    const { tcr } = this;
    if (tcr & TCR_COMPARE) return false; // the data sheet leaves it undefined
    if ((tcr & (TCR_4 | TCR_5)) === TCR_5) return this.out;
    if ((tcr & TCR_OUTPUT) === 0) return false;
    return tcr & TCR_5 ? this.shot === SHOT_HIGH : this.out;
  }

  setCP1(level: boolean): void {
    if (level === this.cp1) return;
    this.cp1 = level;
    if (this.pcr & PCR_RESET || level !== ((this.pcr & PCR_CP1_RISING) !== 0)) return;
    this.raise(FLAG_CP1);
    // Later edges do not replace what is latched: a read of the port does that.
    if (this.pcr & PCR_LATCH && !this.latched) {
      this.latched = true;
      this.latchedPins = this.portInput;
    }
  }

  /** CP2 as an input. */
  setCP2(level: boolean): void {
    if (level === this.cp2) return;
    this.cp2 = level;
    if (this.pcr & (PCR_RESET | PCR_CP2_OUTPUT) || level !== ((this.pcr & PCR_CP2_4) !== 0)) return;
    this.raise(FLAG_CP2);
  }

  /** The gate input, CTG. A board that does not use it ties it low, the level it
   *  starts at. */
  setGate(level: boolean): void {
    if (level === this.gate) return;
    this.gate = level;
    const { tcr } = this;
    if (tcr & TCR_RESET) return;
    if ((tcr & TCR_COMPARE) === 0) {
      if (!level) this.initialiseCounter();
      return;
    }
    const early = this.comparing && !this.timedOut && (tcr & TCR_5) === 0;
    if (level) {
      // Pulse width: the end of the pulse.
      if ((tcr & TCR_4) === 0) return;
      this.comparing = false;
      if (early) this.raise(FLAG_TIMER);
    } else if (early && (tcr & TCR_4) === 0) {
      // Frequency: the next period began before the time-out.
      this.comparing = false;
      this.raise(FLAG_TIMER);
    } else if ((this.flags & FLAG_TIMER) === 0) {
      this.initialiseCounter();
      this.comparing = true;
      this.timedOut = false;
    }
  }

  // ── Timer ───────────────────────────────────────────────────────────────

  /** Let `cycles` of E pass. */
  advance(cycles: number): void {
    if (cycles <= 0) return;
    this.cp2Pulse = false;
    if (this.tcr & TCR_CLOCK_E) this.count(cycles);
  }

  /** One pulse on the external clock input, CTC. */
  pulseCTC(): void {
    if ((this.tcr & TCR_CLOCK_E) === 0) this.count(1);
  }

  private get counting(): boolean {
    const { tcr } = this;
    if (tcr & TCR_RESET) return false;
    if (tcr & TCR_COMPARE) return this.comparing;
    // The gate holds the continuous modes, but not the single-shot ones.
    return (tcr & TCR_5) !== 0 || !this.gate;
  }

  private count(clocks: number): void {
    if (!this.counting) return;
    if (this.tcr & TCR_PRESCALE) {
      const total = this.prescale + clocks;
      this.prescale = total & 7;
      clocks = total >> 3;
    }
    while (clocks > 0) {
      if (clocks <= this.counter) {
        this.counter -= clocks;
        if (this.shot === SHOT_START) this.shot = SHOT_HIGH;
        return;
      }
      clocks -= this.counter + 1;
      this.counter = this.latch;
      this.timeOut();
      if (!this.counting) return;
    }
  }

  private timeOut(): void {
    const { tcr } = this;
    this.shot = SHOT_DONE;
    if (tcr & TCR_COMPARE) {
      this.timedOut = true;
      if (tcr & TCR_5) {
        this.comparing = false;
        this.raise(FLAG_TIMER);
      }
      return;
    }
    // Cascaded single-shot clocks bit 7 out; the continuous modes toggle.
    this.out = (tcr & (TCR_4 | TCR_5)) === TCR_5 ? (tcr & TCR_OUTPUT) !== 0 : !this.out;
    this.raise(FLAG_TIMER);
  }

  /** Load the counter from its latch. Restarting the prescaler with it is our
   *  reading: the data sheet does not say. */
  private initialiseCounter(): void {
    this.counter = this.latch;
    this.prescale = 0;
    this.shot = SHOT_START;
    this.clear(FLAG_TIMER);
    // Only the cascaded single-shot keeps its output through this.
    if ((this.tcr & (TCR_COMPARE | TCR_4 | TCR_5)) !== TCR_5) this.out = false;
  }

  private presetTimer(): void {
    this.initialiseCounter();
    this.out = false;
    this.comparing = this.timedOut = false;
  }

  private writeLatch(lsb: number): void {
    this.latch = (this.msbBuffer << 8) | lsb;
    const { tcr } = this;
    if (tcr & TCR_RESET) this.counter = this.latch;
    else if (tcr & TCR_COMPARE) {
      this.clear(FLAG_TIMER);
      this.comparing = false;
    } else if ((tcr & (TCR_4 | TCR_5)) === 0) this.initialiseCounter();
  }

  // ── Flags ───────────────────────────────────────────────────────────────

  private raise(flag: number): void {
    this.flags |= flag;
    this.seen &= ~flag;
  }

  private clear(flags: number): void {
    this.flags &= ~flags;
    this.seen &= ~flags;
  }

  // ── Bus interface ───────────────────────────────────────────────────────

  /** CPU read of register `reg` (0-7). */
  read(reg: number): number {
    const value = this.peek(reg);
    switch (reg & 7) {
      case 0: case 4: this.seen |= this.flags; break;
      case 3:
        this.latched = false;
        this.portUsed();
        break;
      case 6: this.clear(this.seen & FLAG_TIMER); break;
    }
    return value;
  }

  /** Register `reg` as the CPU would read it, with no side effects. */
  peek(reg: number): number {
    switch (reg & 7) {
      case 1: return this.pcr;
      case 2: return this.ddr;
      case 3: {
        const inputs = this.latched ? this.latchedPins : this.portInput;
        return (this.pdr & this.ddr) | (inputs & ~this.ddr & 0xFF);
      }
      case 5: return this.tcr;
      case 6: return this.counter >> 8;
      case 7: return this.counter & 0xFF;
      default: return this.flags | (this.irq ? 0x80 : 0);
    }
  }

  write(reg: number, value: number): void {
    value &= 0xFF;
    switch (reg & 7) {
      case 1:
        this.pcr = value & 0xBF; // bit 6 is not used
        if ((value & PCR_LATCH) === 0) this.latched = false;
        if (value & PCR_RESET) {
          this.pdr = this.ddr = 0;
          this.latched = false;
          this.clear(FLAG_CP1 | FLAG_CP2);
        }
        break;
      case 2: if ((this.pcr & PCR_RESET) === 0) this.ddr = value; break;
      case 3:
        if ((this.pcr & PCR_RESET) === 0) this.pdr = value;
        this.portUsed();
        break;
      case 5: {
        const compareStarts = (value & ~this.tcr & TCR_COMPARE) !== 0;
        this.tcr = value;
        if (value & TCR_RESET) this.presetTimer();
        else if (compareStarts) this.comparing = false;
        break;
      }
      case 6: this.msbBuffer = value; break;
      case 7: this.writeLatch(value); break;
    }
  }

  /** The CPU read or wrote the port. */
  private portUsed(): void {
    this.clear(this.seen & (FLAG_CP1 | FLAG_CP2));
    // Input/output acknowledge: CP2 goes low for one cycle.
    this.cp2Pulse = (this.pcr & (PCR_CP2_OUTPUT | PCR_CP2_4 | PCR_CP2_3)) === (PCR_CP2_OUTPUT | PCR_CP2_3);
  }

  // ── Snapshot state ────────────────────────────────────────────────────────

  saveState(w: StateSink): void {
    for (const v of [this.pcr, this.ddr, this.pdr, this.tcr, this.portInput, this.flags, this.seen,
      this.msbBuffer, this.prescale, this.shot, this.latchedPins]) w.u8(v);
    w.u16(this.latch);
    w.u16(this.counter);
    for (const v of [this.out, this.comparing, this.timedOut, this.cp1, this.cp2, this.cp2Pulse,
      this.gate, this.latched]) w.bool(v);
  }

  loadState(r: StateSource): void {
    this.pcr = r.u8(); this.ddr = r.u8(); this.pdr = r.u8(); this.tcr = r.u8();
    this.portInput = r.u8(); this.flags = r.u8() & 7; this.seen = r.u8() & 7;
    this.msbBuffer = r.u8(); this.prescale = r.u8() & 7; this.shot = r.u8(); this.latchedPins = r.u8();
    this.latch = r.u16();
    this.counter = r.u16();
    this.out = r.bool(); this.comparing = r.bool(); this.timedOut = r.bool();
    this.cp1 = r.bool(); this.cp2 = r.bool(); this.cp2Pulse = r.bool();
    this.gate = r.bool(); this.latched = r.bool();
  }
}
