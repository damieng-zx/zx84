/**
 * Nc100Asic — the NC100's and NC200's gate array: interrupt mask and status, the 10ms
 * key-scan timer, the control port, the Centronics latch, the beeper, the power
 * latch and the card/battery status byte. Paging lives in {@link Nc100Memory}
 * and the keyboard bytes in {@link Nc100Keyboard}; the port decode in
 * nc100-io.ts ties them together.
 *
 * Interrupt model. The sources feed one level-sensitive /INT line through a
 * mask (port 60h, 1 = enabled). The key-scan and printer-ACK sources are
 * latched here, as are the NC200's On/Off button and floppy controller. The
 * USART's TxRDY pin is latched as it rises: the firmware enables that source,
 * and its handler only clears the bit, though the pin stays up for as long as
 * there is nothing to send. RxRDY is followed as it stands. Which bit is which depends
 * on the model (board.ts). The status register (90h) reports the active sources —
 * see {@link readStatus}. Writing 0 to a latched bit of 90h clears it, and on the
 * NC100 reading the last key byte (B9h) acknowledges key-scan too.
 *
 * The firmware's interrupt handler branches on a 0 in the status register, which
 * settles its polarity. Unverified against hardware: what the NC100's bits above
 * the four sources read, which its firmware never looks at. The NC200's looks at
 * bit 6, a floppy fault that never happens here, so there the spare bits read 1.
 */

import type { I8251 } from '@/cores/i8251.ts';
import {
  CTRL_BAUD_MASK, CTRL_MOTOR_OFF, CTRL_PARALLEL_STROBE, DISK_IDLE, NC100_BAUD_RATES,
  NC100_CPU_CLOCK, NC100_TSTATES_PER_KEYSCAN, NC200_FDC_IRQ_DELAY, POWER_BACKLIGHT_OFF, POWER_ON,
} from './constants.ts';
import { Nc100Beeper } from './beeper.ts';
import { ncBoard, type NcBoard } from './board.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

/** What port 20h holds after a reset: card wait states on the NC100, and the
 *  drive at rest on the NC200. */
const NC100_WAIT_RESET = 0x01;
const NC200_WAIT_RESET = 0x86;

export class Nc100Asic {
  readonly beeper = new Nc100Beeper(NC100_CPU_CLOCK);

  /** Port 00h as written: the display start's top address lines, from bit 7 down. */
  displayPort = 0;
  /** Port 60h: 1 enables a source. */
  irqMask = 0;
  /** Port 20h as written: card wait states, and the NC200's floppy lines. */
  cardWait: number;
  /** Port 30h as written; every bit is 1 after a reset. */
  control = 0xff;
  /** Port 40h: the byte latched for the Centronics port. */
  parallelData = 0;
  /** The CPU's T-state at which the next key scan completes. */
  nextScanT = NC100_TSTATES_PER_KEYSCAN;
  /** Port 70h bit 0 went low: the machine is off. */
  poweredOff = false;
  /** Port 70h as written. */
  powerPort = POWER_ON;
  /** When the floppy controller's INT is due to be reported, or Infinity. */
  fdcIrqAt = Infinity;

  /** Battery levels the status byte reports. Healthy by default. */
  lithiumLow = false;
  alkalineLow = false;
  cardBatteryLow = false;

  /** Bytes the program has strobed out of the Centronics port. */
  readonly printerOut: number[] = [];

  private latch = 0;
  /** The USART's TxRDY pin when last looked at. */
  private txReady = false;
  /** The latched interrupt sources; the USART's receiver is a level. */
  private readonly latched: number;

  constructor(private readonly uart: I8251, private readonly board: NcBoard = ncBoard('nc100')) {
    const { irq } = board;
    this.latched = irq.uartTx | irq.keyScan | irq.parallelAck | irq.power | irq.fdc;
    this.cardWait = this.waitReset;
  }

  private get waitReset(): number { return this.board.floppy ? NC200_WAIT_RESET : NC100_WAIT_RESET; }

  /** Power-on / reset pin. RAM and the clock are not touched. */
  reset(nowT: number): void {
    this.displayPort = 0;
    this.irqMask = 0;
    this.cardWait = this.waitReset;
    this.control = 0xff;                               // not a strobe: nothing is printed
    this.uart.rxBitCycles = this.uart.txBitCycles = this.uartBitCycles;
    this.parallelData = 0;
    this.latch = 0;
    this.txReady = false;
    this.poweredOff = false;
    this.powerPort = POWER_ON;
    this.fdcIrqAt = Infinity;
    this.nextScanT = nowT + NC100_TSTATES_PER_KEYSCAN;
    this.beeper.reset();
  }

  // ── Interrupts ───────────────────────────────────────────────────────────

  /** Sources active right now, as set bits. */
  get active(): number {
    return this.latch | (this.uart.rxRdyPin ? this.board.irq.uartRx : 0);
  }

  /** Latch the transmitter becoming ready. */
  private watchTx(): void {
    const ready = this.uart.txRdyPin;
    if (ready && !this.txReady) this.latch |= this.board.irq.uartTx;
    this.txReady = ready;
  }

  /** The /INT line: any enabled source active. */
  get irqLine(): boolean {
    this.watchTx();
    return (this.active & this.irqMask) !== 0;
  }

  /** Port 90h read: an active source reads 0. */
  readStatus(): number {
    this.watchTx();
    return ~this.active & this.board.statusMask;
  }

  /** Port 90h write: writing 0 to a latched source's bit clears it. */
  writeStatus(value: number): void { this.latch &= value | ~this.latched; }

  /** B9h was read, which on the NC100 acknowledges the key-scan interrupt. */
  acknowledgeKeyScan(): void {
    if (this.board.keyReadAcknowledges) this.latch &= ~this.board.irq.keyScan;
  }

  /** The On/Off button, where it is an interrupt like any other (the NC200). */
  powerButton(): void { this.latch |= this.board.irq.power; }

  /** The floppy controller has raised INT: its interrupt follows shortly. */
  fdcInt(nowT: number): void { this.fdcIrqAt = nowT + NC200_FDC_IRQ_DELAY; }

  /** Report a floppy interrupt whose time has come. */
  tickFdc(nowT: number): void {
    if (nowT < this.fdcIrqAt) return;
    this.fdcIrqAt = Infinity;
    this.latch |= this.board.irq.fdc;
  }

  /** The printer acknowledged a byte. */
  printerAck(): void { this.latch |= this.board.irq.parallelAck; }

  /** Advance the key-scan timer to T-state `nowT`; raises the interrupt each 10ms. */
  scan(nowT: number): void {
    while (nowT >= this.nextScanT) {
      this.latch |= this.board.irq.keyScan;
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
    this.powerPort = value;
    if ((value & POWER_ON) === 0) this.poweredOff = true;
  }

  /** The NC200's backlight is on. */
  get backlight(): boolean {
    return this.board.backlight && !this.poweredOff && (this.powerPort & POWER_BACKLIGHT_OFF) === 0;
  }

  /** The NC200's drive motor is on. Two ports have a hand in it: the firmware
   *  sets both to start it and to stop it, but switches off by way of 30h alone. */
  get motorOn(): boolean {
    return this.board.floppy && !this.poweredOff
      && (this.cardWait & DISK_IDLE) === 0 && (this.control & CTRL_MOTOR_OFF) === 0;
  }

  // ── Card and battery status (A0h) ──────────────────────────────────────

  /**
   * NC100: bit 7 card absent · 6 card write-protected · 5 input voltage at least
   * 4V · 4 card battery good · 3 alkaline cells low · 2 lithium cell low ·
   * 1 printer not busy · 0 printer ACK.
   *
   * NC200: 7, 6 and 4 the same · 5 lithium cell low · 2 main batteries low ·
   * 0 too low to run the drive. The printer's BUSY has a port of its own.
   */
  cardStatus(cardPresent: boolean, writeProtected: boolean): number {
    if (this.board.floppy) {
      return (cardPresent ? 0 : 0x80)
        | (cardPresent && writeProtected ? 0x40 : 0)
        | (this.lithiumLow ? 0x20 : 0)
        | (cardPresent && this.cardBatteryLow ? 0 : 0x10)
        | (this.alkalineLow ? 0x05 : 0);
    }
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

  /** What only the NC200 has, kept apart so an NC100's state is as it always was. */
  saveNc200State(w: StateWriter): void {
    w.u8(this.powerPort);
    w.f64(this.fdcIrqAt);
  }

  loadNc200State(r: StateReader): void {
    this.powerPort = r.u8();
    this.fdcIrqAt = r.f64();
  }

  loadState(r: StateReader): void {
    this.displayPort = r.u8(); this.irqMask = r.u8(); this.cardWait = r.u8(); this.control = r.u8();
    this.parallelData = r.u8(); this.latch = r.u8(); this.poweredOff = r.bool();
    this.txReady = true;                               // if the pin is up, the latch already says so
    this.nextScanT = r.f64();
    this.lithiumLow = r.bool(); this.alkalineLow = r.bool(); this.cardBatteryLow = r.bool();
    for (const t of [this.beeper.a, this.beeper.b]) t.loadState(r);
    this.uart.rxBitCycles = this.uart.txBitCycles = this.uartBitCycles;
  }
}
