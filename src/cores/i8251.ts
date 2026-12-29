/**
 * Intel 8251 / NEC µPD71051 Universal Synchronous/Asynchronous Receiver
 * Transmitter, asynchronous mode.
 *
 * Two registers selected by C/D: data (read/write) and control (write) /
 * status (read). The first control write after a reset is the *mode
 * instruction* (baud-rate factor, character length, parity, stop bits); every
 * later one is a *command instruction* (transmit and receive enable, DTR, RTS,
 * send break, error reset, internal reset). Command bit 6 returns the chip to
 * expecting a mode instruction.
 *
 * Like the 6850 the chip is clocked from a baud-rate generator outside it, so
 * the owning machine sets the CPU cycles per bit (`rxBitCycles`/`txBitCycles`
 * — the mode's ×1/×16/×64 factor is reported by `clockDivide`) and steps the
 * chip with its running cycle count. The receive line is an input the machine
 * drives (`setRxLine`); a finished transmit byte is reported through
 * `onTxByte`.
 *
 * Differences from the 6850 that matter to software: an overrun *overwrites*
 * the unread character, the error flags are sticky until command bit 4
 * (error reset) rather than clearing as the data register is read, and the
 * TxRDY / RxRDY / TxEMPTY outputs are pins (`txRdyPin`, `rxRdyPin`) that a
 * machine may route to an interrupt controller.
 *
 * Not modelled: synchronous mode. Selecting it consumes the sync characters
 * the datasheet says follow, so the mode/command sequencing stays right, but
 * nothing is received or transmitted.
 *
 * Reference: Intel 8251A datasheet. The µPD71051 is register-compatible.
 */

import { AsyncSerialReceiver, type RxFormat } from '@/utils/async-serial-rx.ts';
import type { StateSink, StateSource } from '@/utils/state-stream.ts';

const ST_TXRDY = 0x01;
const ST_RXRDY = 0x02;
const ST_TXEMPTY = 0x04;
const ST_PE = 0x08;
const ST_OE = 0x10;
const ST_FE = 0x20;
const ST_BRKDET = 0x40;
const ST_DSR = 0x80;

const CMD_TXEN = 0x01;
const CMD_RXE = 0x04;
const CMD_SBRK = 0x08;
const CMD_ER = 0x10;
const CMD_IR = 0x40;

const DATA_BITS = [5, 6, 7, 8] as const;

export class I8251 {
  /** CPU cycles per received bit (set from the baud-rate generator). */
  get rxBitCycles(): number { return this.rx.bitCycles; }
  set rxBitCycles(v: number) { this.rx.bitCycles = v; }
  /** CPU cycles per transmitted bit. */
  txBitCycles = 1000;

  /** A byte has started shifting out of the transmitter. */
  onTxByte: (value: number, startCycle: number) => void = () => {};

  /** The mode instruction last written (0 until one has been). */
  private mode = 0;
  private command = 0;
  /** What the next control write is: 0 = mode, 1 = first sync char, 2 = second, 3 = command. */
  private expect: 0 | 1 | 2 | 3 = 0;
  private status = 0;
  private rxData = 0;
  private dsrActive = false;
  private ctsActive = true;
  private rxLevel = 1;
  private rxSince = 0;
  private now = 0;

  private txHold = -1;                  // byte waiting for the shifter, or -1
  private txHoldAt = 0;
  private txFrameBits = 10;
  private txEnd = 0;                    // cycle the shifter frees up

  private readonly rx = new AsyncSerialReceiver();

  constructor() {
    this.rx.onFrame = (f) => {
      if (this.status & ST_RXRDY) this.status |= ST_OE;          // unread byte is overwritten
      this.rxData = f.value;
      this.status |= ST_RXRDY;
      if (f.parityError) this.status |= ST_PE;
      if (f.framingError) this.status |= ST_FE;
      // A frame of all zeros with a low stop bit is a break.
      if (f.framingError && f.value === 0) this.status |= ST_BRKDET;
    };
    this.reset();
  }

  /** Power-on / RESET pin: the next control write is a mode instruction. */
  reset(): void {
    this.mode = 0;
    this.command = 0;
    this.expect = 0;
    this.status = 0;
    this.txHold = -1;
    this.txEnd = 0;
    this.applyMode();
    this.rx.reset();
  }

  private isSync(): boolean { return (this.mode & 3) === 0; }

  private applyMode(): void {
    const stop = this.mode >> 6;
    const parity = (this.mode & 0x10) === 0 ? 'none' : (this.mode & 0x20) ? 'even' : 'odd';
    const dataBits = DATA_BITS[(this.mode >> 2) & 3];
    // The receiver checks the first stop bit only, whatever the stop length.
    const fmt: RxFormat = { dataBits, parity, stopBits: 1 };
    this.rx.format = fmt;
    const stopBits = stop === 3 ? 2 : stop === 2 ? 1.5 : 1;
    this.txFrameBits = 1 + dataBits + (parity === 'none' ? 0 : 1) + stopBits;
  }

  /** Clock divide selected by the mode instruction: 1, 16 or 64; 0 in sync mode. */
  get clockDivide(): number { return [0, 1, 16, 64][this.mode & 3]; }

  /** Character length (5–8) selected by the mode instruction. */
  get dataBits(): number { return DATA_BITS[(this.mode >> 2) & 3]; }

  /** TxD forced low by the send-break command bit. */
  get txBreak(): boolean { return (this.command & CMD_SBRK) !== 0; }

  /** DTR / RTS output pins as the last command instruction set them. */
  get dtr(): boolean { return (this.command & 0x02) !== 0; }
  get rts(): boolean { return (this.command & 0x20) !== 0; }

  /** TxRDY pin: buffer empty, transmitter enabled and /CTS asserted. */
  get txRdyPin(): boolean {
    return this.txHold < 0 && (this.command & CMD_TXEN) !== 0 && this.ctsActive;
  }

  /** RxRDY pin: a character is waiting in the receive buffer. */
  get rxRdyPin(): boolean { return (this.status & ST_RXRDY) !== 0; }

  // ── Bus interface ────────────────────────────────────────────────────────

  /** Read the data register. */
  readData(): number {
    this.status &= ~ST_RXRDY;
    return this.rxData;
  }

  /** Read the status register. */
  readStatus(): number {
    let s = this.status & (ST_RXRDY | ST_PE | ST_OE | ST_FE | ST_BRKDET);
    if (this.txHold < 0) s |= ST_TXRDY;
    if (this.txHold < 0 && this.now >= this.txEnd) s |= ST_TXEMPTY;
    if (this.dsrActive) s |= ST_DSR;
    return s;
  }

  writeData(value: number): void {
    this.txHold = value & 0xFF;
    this.txHoldAt = this.now;
  }

  /** Write the control register: mode, sync character or command instruction. */
  writeControl(value: number): void {
    value &= 0xFF;
    switch (this.expect) {
      case 0:
        this.mode = value;
        this.applyMode();
        if (this.isSync()) this.expect = (value & 0x80) !== 0 ? 2 : 1;   // bit 7: single sync char
        else this.expect = 3;
        return;
      case 1: this.expect = 2; return;                  // first sync character
      case 2: this.expect = 3; return;                  // second (or only) sync character
      case 3:
        break;
    }
    this.command = value;
    if (value & CMD_ER) this.status &= ~(ST_PE | ST_OE | ST_FE);
    if (value & CMD_IR) {
      this.expect = 0;
      this.txHold = -1;
      this.rx.reset();
      this.status &= ~(ST_RXRDY | ST_PE | ST_OE | ST_FE | ST_BRKDET);
    }
  }

  // ── Pins ─────────────────────────────────────────────────────────────────

  /** Receive data line (1 = mark) and the cycle it last changed. */
  setRxLine(level: number, since: number): void {
    this.rxLevel = level;
    this.rxSince = since;
    if (level === 1) this.status &= ~ST_BRKDET;       // break detect follows the line
  }

  /** The /DSR input: true = asserted (low on the pin). Reads back in status bit 7. */
  setDsr(active: boolean): void { this.dsrActive = active; }

  /** The /CTS input: true = asserted. A de-asserted /CTS holds the transmitter. */
  setCts(active: boolean): void { this.ctsActive = active; }

  // ── Time ─────────────────────────────────────────────────────────────────

  /** Step to CPU cycle `now`: sample the receive line, run the transmitter. */
  tick(now: number): void {
    this.now = now;
    if (!this.isSync() && (this.command & CMD_RXE) !== 0) {
      this.rx.step(now, this.rxLevel, this.rxSince);
    }
    if (this.txHold >= 0 && !this.isSync() && (this.command & CMD_TXEN) !== 0 && this.ctsActive) {
      // As on the 6850, an idle transmitter takes a byte into its shift register
      // on the next bit-clock boundary rather than at once, so TxRDY stays low
      // for up to a bit time after the write.
      const start = this.txEnd <= this.txHoldAt ? this.txHoldAt + this.txBitCycles : this.txEnd;
      if (now >= start) {
        const byte = this.txHold;
        this.txHold = -1;
        this.txEnd = start + this.txFrameBits * this.txBitCycles;
        this.onTxByte(byte, start);
      }
    }
  }

  // ── Snapshot state ────────────────────────────────────────────────────────

  saveState(w: StateSink): void {
    w.u8(this.mode); w.u8(this.command); w.u8(this.expect); w.u8(this.status); w.u8(this.rxData);
    w.bool(this.dsrActive); w.bool(this.ctsActive);
    w.u8(this.rxLevel); w.f64(this.rxSince); w.f64(this.now);
    w.i32(this.txHold); w.f64(this.txHoldAt); w.f64(this.txEnd);
    w.f64(this.txBitCycles); w.f64(this.rx.bitCycles);
    this.rx.saveState(w);
  }

  loadState(r: StateSource): void {
    this.mode = r.u8(); this.command = r.u8(); this.expect = r.u8() as 0 | 1 | 2 | 3;
    this.status = r.u8(); this.rxData = r.u8();
    this.dsrActive = r.bool(); this.ctsActive = r.bool();
    this.rxLevel = r.u8(); this.rxSince = r.f64(); this.now = r.f64();
    this.txHold = r.i32(); this.txHoldAt = r.f64(); this.txEnd = r.f64();
    this.txBitCycles = r.f64(); this.rx.bitCycles = r.f64();
    this.applyMode();
    this.rx.loadState(r);
  }
}
