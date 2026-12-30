/**
 * The 128-byte I²C EEPROM, clocked a line at a time by a master written here from
 * the protocol pages of Philips's PCA8581 data sheet (1997 Apr 02, 7.1 to 7.5):
 * the address 1010 A2 A1 A0 R/W, acknowledges, writes within one row of eight that
 * happen after the STOP and take 7 ms, reads that run through the memory.
 */

import { describe, it, expect } from 'vitest';
import { I2cEeprom } from '@/cores/i2c-eeprom.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

const WRITE_TIME = 7;

class Master {
  time = 0;
  chip = new I2cEeprom(() => this.time, WRITE_TIME);
  private sda = true;
  private scl = true;
  private put(scl: boolean, sda: boolean): void {
    // Never both at once: SDA moves first, then the clock.
    if (sda !== this.sda) this.chip.setLines(this.scl, sda);
    this.sda = sda;
    if (scl !== this.scl) this.chip.setLines(scl, sda);
    this.scl = scl;
  }
  start(): void { this.put(this.scl, true); this.put(true, true); this.put(true, false); this.put(false, false); }
  stop(): void { this.put(false, false); this.put(true, false); this.put(true, true); }
  /** One clock with `sda` on the line; returns the line while SCL is high. */
  bit(sda: boolean): boolean {
    this.put(false, sda);
    this.put(true, sda);
    const line = sda && this.chip.sdaOut;
    this.put(false, sda);
    return line;
  }
  /** Send a byte; true if it was acknowledged. */
  send(value: number): boolean {
    for (let n = 7; n >= 0; n--) this.bit(((value >> n) & 1) !== 0);
    return !this.bit(true);
  }
  receive(more: boolean): number {
    let value = 0;
    for (let n = 0; n < 8; n++) value = (value << 1) | (this.bit(true) ? 1 : 0);
    this.bit(!more);
    return value;
  }
  write(at: number, ...bytes: number[]): boolean[] {
    this.start();
    const acks = [0xA0, at, ...bytes].map(b => this.send(b));
    this.stop();
    return acks;
  }
  read(at: number, count = 1): number[] {
    this.start(); this.send(0xA0); this.send(at);
    this.start(); this.send(0xA1);
    const got = Array.from({ length: count }, (_, n) => this.receive(n < count - 1));
    this.stop();
    return got;
  }
}

describe('a 128-byte I2C EEPROM', () => {
  it('acknowledges each byte of a write, and gives the bytes back', () => {
    const m = new Master();
    expect(m.write(0x12, 0xA5, 0x00, 0xFF)).toEqual([true, true, true, true, true]);
    m.time += WRITE_TIME;
    expect(m.read(0x12, 3)).toEqual([0xA5, 0x00, 0xFF]);
  });

  it('answers to its own address only', () => {
    const m = new Master();
    m.start();
    expect(m.send(0xA2)).toBe(false);
    m.stop();
    m.start();
    expect(m.send(0x50)).toBe(false);
  });

  it('ignores the top bit of the word address', () => {
    const m = new Master();
    m.chip.data[0x7F] = 0x30;
    expect(m.read(0xFF)).toEqual([0x30]);
  });

  it('writes nothing until the STOP, then is deaf for the write time', () => {
    const m = new Master();
    m.start(); m.send(0xA0); m.send(0); m.send(0x77);
    expect(m.chip.data[0]).toBe(0);
    m.stop();
    expect(m.chip.data[0]).toBe(0x77);
    m.time += WRITE_TIME - 1;
    m.start();
    expect(m.send(0xA0)).toBe(false);
    m.stop();
    m.time += 1;
    m.start();
    expect(m.send(0xA0)).toBe(true);
  });

  it('writes nothing when another START comes instead of the STOP', () => {
    const m = new Master();
    m.start(); m.send(0xA0); m.send(0); m.send(0x77);
    m.start(); m.send(0xA1); m.receive(false); m.stop();
    expect(m.chip.data[0]).toBe(0);
  });

  it('keeps a write within its row of eight', () => {
    // The data sheet's own example: six bytes from X0010101 land in row 2 at
    // columns 5, 6, 7, 0, 1 and 2.
    const m = new Master();
    m.write(0x15, 1, 2, 3, 4, 5, 6);
    expect(Array.from(m.chip.data.subarray(0x10, 0x19))).toEqual([4, 5, 6, 0, 0, 1, 2, 3, 0]);
  });

  it('reads on through the rows and round from the last byte to the first', () => {
    const m = new Master();
    m.chip.data.forEach((_, n, d) => { d[n] = n; });
    expect(m.read(0x06, 4)).toEqual([6, 7, 8, 9]);
    expect(m.read(0x7E, 3)).toEqual([0x7E, 0x7F, 0]);
  });

  it('lets go of the bus when a byte it sent is not acknowledged', () => {
    const m = new Master();
    m.start(); m.send(0xA1); m.receive(false);
    expect(m.bit(true)).toBe(true);
  });

  it('carries a transfer in progress through a snapshot', () => {
    const m = new Master();
    m.chip.data[5] = 0x5A;
    m.start(); m.send(0xA0); m.send(5); m.start(); m.send(0xA1);
    const w = new StateWriter();
    m.chip.saveState(w);
    const chip = new I2cEeprom(() => m.time, WRITE_TIME);
    chip.data[5] = 0x5A;
    chip.loadState(new StateReader(w.finish()));
    m.chip = chip;
    expect(m.receive(false)).toBe(0x5A);
  });
});
