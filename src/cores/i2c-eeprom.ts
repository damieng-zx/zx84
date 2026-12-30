/**
 * A 128-byte EEPROM on the I²C bus: the Philips PCD8572 and its replacement, the
 * PCA8581.
 *
 * The chip is a slave at address 1010 A2 A1 A0 (all three pins low here). A
 * transfer is framed by SDA changing while SCL is high: falling starts it and
 * rising stops it. Within one, SDA is taken as SCL rises and changed while it is
 * low, eight bits a byte, top bit first, and then an acknowledge from whoever
 * was listening:
 *
 *   write   START, address + 0, word address, one to eight bytes, STOP
 *   read    START, address + 1, then bytes until one is not acknowledged. They
 *           come from where the word address was left, so a read of a chosen
 *           byte is a write that stops short of its data, and another START
 *
 * The top bit of the word address is ignored. Bytes written go to one row of
 * eight, whichever the first was in, and run on from its end to its start; they
 * are programmed together after the STOP. Until that is done the chip does not
 * answer to its address. A read runs on through the whole memory.
 *
 * Both lines are open collector with a pull-up. The owner tells `setLines` what
 * it is doing to them, and SDA is low when either side holds it (`sdaOut`).
 *
 * Reference: Philips PCA8581 data sheet, 1997 Apr 02.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

export const I2C_EEPROM_SIZE = 128;
const ROW = 8;
/** 1010 000x: the address byte without its read/write bit. */
const SLAVE_ADDRESS = 0xA0;

const IDLE = 0;
/** Taking in the address byte, the word address, or a byte to store. */
const ADDRESS = 1;
const WORD = 2;
const STORE = 3;
/** Giving bytes out. */
const SEND = 4;

export class I2cEeprom {
  readonly data = new Uint8Array(I2C_EEPROM_SIZE);
  /** The chip's side of SDA: false while it holds the line low. */
  sdaOut = true;

  private scl = true;
  private sda = true;
  private phase = IDLE;
  /** Clocks of the byte in progress so far; the ninth is the acknowledge. */
  private clocks = 0;
  private shift = 0;
  private wordAddress = 0;
  /** The row being filled, and which of its bytes have been. */
  private readonly row = new Uint8Array(ROW);
  private rowMask = 0;
  private busyUntil = 0;

  /** `now` is any clock, and `writeTime` how long programming a row takes by it. */
  constructor(private readonly now: () => number, private readonly writeTime: number) {}

  /** The chip is programming, and deaf. */
  get busy(): boolean { return this.now() < this.busyUntil; }

  /** What the owner is doing to the two lines: false is holding one low. */
  setLines(scl: boolean, sda: boolean): void {
    if (scl && this.scl) {
      if (sda !== this.sda) {
        // The chip's own hold on the line would hide the change from both.
        if (this.sdaOut) { if (sda) this.stop(); else this.start(); }
      }
    } else if (scl !== this.scl) {
      this.scl = scl;
      if (scl) this.clockRise(sda); else this.clockFall();
    }
    this.sda = sda;
  }

  private start(): void {
    this.phase = ADDRESS;
    this.clocks = 0;
    this.shift = 0;
    this.rowMask = 0;
  }

  private stop(): void {
    if (this.phase === STORE && this.rowMask !== 0) {
      const at = this.wordAddress & ~(ROW - 1);
      for (let n = 0; n < ROW; n++) if ((this.rowMask >> n) & 1) this.data[at + n] = this.row[n];
      this.busyUntil = this.now() + this.writeTime;
    }
    this.phase = IDLE;
    this.rowMask = 0;
  }

  private clockRise(sda: boolean): void {
    if (this.phase === IDLE) return;
    this.clocks++;
    if (this.phase !== SEND) {
      if (this.clocks <= 8) this.shift = ((this.shift << 1) | (sda ? 1 : 0)) & 0xFF;
    } else if (this.clocks === 9 && sda && this.sdaOut) {
      this.phase = IDLE;                  // not acknowledged: that was the last
    }
  }

  private clockFall(): void {
    if (this.phase === IDLE) { this.sdaOut = true; return; }
    if (this.clocks < 8) {
      if (this.phase === SEND) this.sendBit();
      return;
    }
    if (this.clocks === 8) {
      // The ninth clock is the listener's.
      this.sdaOut = this.phase === SEND || !this.takeByte(this.shift);
      return;
    }
    this.sdaOut = true;
    this.clocks = 0;
    if (this.phase === SEND) {
      this.shift = this.data[this.wordAddress];
      this.wordAddress = (this.wordAddress + 1) & (I2C_EEPROM_SIZE - 1);
      this.sendBit();
    } else {
      this.shift = 0;
    }
  }

  private sendBit(): void { this.sdaOut = ((this.shift >> (7 - this.clocks)) & 1) !== 0; }

  /** A whole byte is in. Returns whether to acknowledge it. The phase it leads to
   *  starts with the clock after the acknowledge. */
  private takeByte(value: number): boolean {
    switch (this.phase) {
      case ADDRESS:
        if ((value & 0xFE) !== SLAVE_ADDRESS || this.busy) { this.phase = IDLE; return false; }
        this.phase = (value & 1) !== 0 ? SEND : WORD;
        return true;
      case WORD:
        this.wordAddress = value & (I2C_EEPROM_SIZE - 1);
        this.phase = STORE;
        return true;
      default: {
        const column = this.wordAddress & (ROW - 1);
        this.row[column] = value;
        this.rowMask |= 1 << column;
        this.wordAddress = (this.wordAddress & ~(ROW - 1)) | ((column + 1) & (ROW - 1));
        return true;
      }
    }
  }

  /** Let go of the bus, as at power-on. The bytes stay; `now` may start again. */
  reset(): void {
    this.scl = this.sda = this.sdaOut = true;
    this.phase = IDLE;
    this.clocks = this.shift = this.rowMask = 0;
    this.busyUntil = 0;
  }

  /** Snapshot: how the bus stands, without the bytes (they are the owner's). */
  saveState(w: StateSink): void {
    w.bool(this.scl); w.bool(this.sda); w.bool(this.sdaOut);
    w.u8(this.phase); w.u8(this.clocks); w.u8(this.shift); w.u8(this.wordAddress);
    w.raw(this.row); w.u8(this.rowMask); w.f64(this.busyUntil);
  }

  loadState(r: StateSource): void {
    this.scl = r.bool(); this.sda = r.bool(); this.sdaOut = r.bool();
    this.phase = r.u8(); this.clocks = r.u8(); this.shift = r.u8();
    this.wordAddress = r.u8() & (I2C_EEPROM_SIZE - 1);
    r.rawInto(this.row); this.rowMask = r.u8(); this.busyUntil = r.f64();
  }
}
