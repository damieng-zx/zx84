/**
 * Nc100Asic — the NC100's gate array: interrupt mask and status, the 10ms
 * key-scan timer, the control port, the Centronics latch, the beeper, the power
 * latch and the card/battery status byte. Paging lives in {@link Nc100Memory}
 * and the keyboard bytes in {@link Nc100Keyboard}; the port decode in
 * nc100-io.ts ties them together.
 *
 * Interrupt model. Four sources feed one level-sensitive /INT line through a
 * mask (port 60h, 1 = enabled). The key-scan and printer-ACK sources are
 * latched here; the two UART sources follow the USART's own RxRDY and TxRDY
 * pins. The status register (90h) reports the active sources — see
 * {@link readStatus}. Reading the last key byte (B9h)
 * acknowledges key-scan; writing 0 to a latched bit of 90h clears it.
 *
 * The firmware's interrupt handler branches on a 0 in the status register, which
 * settles its polarity. Unverified against hardware: what the bits above the four
 * sources read, which the firmware never looks at.
 */

import type { I8251 } from '@/cores/i8251.ts';
import {
  CTRL_BAUD_MASK, CTRL_PARALLEL_STROBE, IRQ_KEYSCAN, IRQ_PARALLEL_ACK, IRQ_UART_RX, IRQ_UART_TX,
  NC100_BAUD_RATES, NC100_CPU_CLOCK, NC100_TSTATES_PER_KEYSCAN,
} from './constants.ts';
import { Nc100Beeper } from './beeper.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

/** The latched interrupt sources; the UART ones are levels. */
const LATCHED = IRQ_KEYSCAN | IRQ_PARALLEL_ACK;

export class Nc100Asic {
  readonly beeper = new Nc100Beeper(NC100_CPU_CLOCK);

  /** Port 00h as written: A15-A12 of the display start in the high nibble. */
  displayPort = 0;
  /** Port 60h: 1 enables a source. */
  irqMask = 0;
  /** Port 20h: card wait states. */
  cardWait = 1;
  /** Port 30h as written; every bit is 1 after a reset. */
  control = 0xff;
  /** Port 40h: the byte latched for the Centronics port. */
  parallelData = 0;
  /** The CPU's T-state at which the next key scan completes. */
  nextScanT = NC100_TSTATES_PER_KEYSCAN;
  /** Port 70h bit 0 went low: the machine is off. */
  poweredOff = false;

  /** Battery levels the status byte reports. Healthy by default. */
  lithiumLow = false;
  alkalineLow = false;
  cardBatteryLow = false;

  /** Bytes the program has strobed out of the Centronics port. */
  readonly printerOut: number[] = [];

  private latch = 0;

  constructor(private readonly uart: I8251) {}

  /** Power-on / reset pin. RAM and the clock are not touched. */
  reset(nowT: number): void {
    this.displayPort = 0;
    this.irqMask = 0;
    this.cardWait = 1;
    this.control = 0xff;                               // not a strobe: nothing is printed
    this.uart.rxBitCycles = this.uart.txBitCycles = this.uartBitCycles;
    this.parallelData = 0;
    this.latch = 0;
    this.poweredOff = false;
    this.nextScanT = nowT + NC100_TSTATES_PER_KEYSCAN;
    this.beeper.reset();
  }

  // ── Interrupts ───────────────────────────────────────────────────────────

  /** Sources active right now, as set bits (key-scan 08h, ACK 04h, Tx 02h, Rx 01h). */
  get active(): number {
    return this.latch
      | (this.uart.rxRdyPin ? IRQ_UART_RX : 0)
      | (this.uart.txRdyPin ? IRQ_UART_TX : 0);
  }

  /** The /INT line: any enabled source active. */
  get irqLine(): boolean { return (this.active & this.irqMask) !== 0; }

  /** Port 90h read: an active source reads 0. */
  readStatus(): number { return ~this.active & 0x0f; }

  /** Port 90h write: writing 0 to a latched source's bit clears it. */
  writeStatus(value: number): void { this.latch &= value | ~LATCHED; }

  /** B9h was read: the key-scan interrupt is acknowledged. */
  acknowledgeKeyScan(): void { this.latch &= ~IRQ_KEYSCAN; }

  /** The printer acknowledged a byte. */
  printerAck(): void { this.latch |= IRQ_PARALLEL_ACK; }

  /** Advance the key-scan timer to T-state `nowT`; raises the interrupt each 10ms. */
  scan(nowT: number): void {
    while (nowT >= this.nextScanT) {
      this.latch |= IRQ_KEYSCAN;
      this.nextScanT += NC100_TSTATES_PER_KEYSCAN;
    }
  }

  // ── Control port (30h) ─────────────────────────────────────────────────

  /** UART baud rate selected by the control port. */
  get baud(): number { return NC100_BAUD_RATES[this.control & CTRL_BAUD_MASK]; }

  /** CPU T-states per UART bit at the selected baud rate. */
  get uartBitCycles(): number { return NC100_CPU_CLOCK / this.baud; }

  /** Write the control port. A rising edge on the strobe bit clocks the latched
   *  byte out of the Centronics port. */
  writeControl(value: number): void {
    const rising = (value & CTRL_PARALLEL_STROBE) !== 0 && (this.control & CTRL_PARALLEL_STROBE) === 0;
    this.control = value & 0xff;
    this.uart.rxBitCycles = this.uart.txBitCycles = this.uartBitCycles;
    if (rising) this.printerOut.push(this.parallelData);
  }

  // ── Power (70h) ────────────────────────────────────────────────────────

  /** Bit 0 low powers the machine off; a 1 has no effect. */
  writePower(value: number): void {
    if ((value & 1) === 0) this.poweredOff = true;
  }

  // ── Card and battery status (A0h) ──────────────────────────────────────

  /**
   * bit 7 card absent · 6 card write-protected · 5 input voltage at least 4V ·
   * 4 card battery good · 3 alkaline cells low · 2 lithium cell low ·
   * 1 printer not busy · 0 printer ACK.
   */
  cardStatus(cardPresent: boolean, writeProtected: boolean): number {
    return (cardPresent ? 0 : 0x80)
      | (cardPresent && writeProtected ? 0x40 : 0)
      | 0x20
      | (cardPresent && !this.cardBatteryLow ? 0x10 : 0)
      | (this.alkalineLow ? 0x08 : 0)
      | (this.lithiumLow ? 0x04 : 0)
      | 0x02;
  }

  // ── Snapshot state ─────────────────────────────────────────────────────

  saveState(w: StateWriter): void {
    w.u8(this.displayPort); w.u8(this.irqMask); w.u8(this.cardWait); w.u8(this.control);
    w.u8(this.parallelData); w.u8(this.latch); w.bool(this.poweredOff);
    w.f64(this.nextScanT);
    w.bool(this.lithiumLow); w.bool(this.alkalineLow); w.bool(this.cardBatteryLow);
    for (const t of [this.beeper.a, this.beeper.b]) t.saveState(w);
  }

  loadState(r: StateReader): void {
    this.displayPort = r.u8(); this.irqMask = r.u8(); this.cardWait = r.u8(); this.control = r.u8();
    this.parallelData = r.u8(); this.latch = r.u8(); this.poweredOff = r.bool();
    this.nextScanT = r.f64();
    this.lithiumLow = r.bool(); this.alkalineLow = r.bool(); this.cardBatteryLow = r.bool();
    for (const t of [this.beeper.a, this.beeper.b]) t.loadState(r);
    this.uart.rxBitCycles = this.uart.txBitCycles = this.uartBitCycles;
  }
}
