/**
 * The TI-99/4A's GROMs (TMC0430): ROMs that keep their own address.
 *
 * TI's own custom part, of 6K each at 8K intervals. The CPU sends an address in
 * two writes, high byte first, and then reads bytes one after another from a
 * single port. Every GROM on the bus follows the same address, whichever holds
 * it, so they are one counter here.
 *
 * The chip fetches a byte ahead: writing the second address byte fetches the
 * byte there, and each data read gives the byte in hand and fetches the next.
 * So the address reads back one more than the byte about to be read. The
 * counter is 13 bits wide; the three above it, which pick the chip, never move.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

/** The console's three, and where a cartridge's five start. */
export const CARTRIDGE_GROM = 0x6000;

const CHIP = 0xE000;
const WITHIN_CHIP = 0x1FFF;

export class Ti99Grom {
  private readonly data = new Uint8Array(0x10000);
  /** The address counter. */
  address = 0;
  /** The byte fetched ahead. */
  buffer = 0;
  /** The next address byte written is the low one. */
  private low = false;

  /** Put GROMs in, from address 0 for the console's and {@link CARTRIDGE_GROM}
   *  for a cartridge's, in place of the ones there. Where there is none reads 0. */
  load(data: Uint8Array, base = 0): void {
    const end = base === 0 ? CARTRIDGE_GROM : this.data.length;
    this.data.fill(0, base, end);
    this.data.set(data.subarray(0, end - base), base);
  }

  get contents(): Uint8Array { return this.data.subarray(0, CARTRIDGE_GROM); }
  get cartridge(): Uint8Array { return this.data.subarray(CARTRIDGE_GROM); }

  reset(): void {
    this.address = this.buffer = 0;
    this.low = false;
  }

  /** The GROM address of the byte the next data read gives. */
  get readAddress(): number { return (this.address & CHIP) | ((this.address - 1) & WITHIN_CHIP); }

  private fetch(): void {
    this.buffer = this.data[this.address];
    this.address = (this.address & CHIP) | ((this.address + 1) & WITHIN_CHIP);
  }

  readData(): number {
    this.low = false;
    const value = this.buffer;
    this.fetch();
    return value;
  }

  /** The high byte of the counter, whose low byte then takes its place: two
   *  reads give the address, and lose it. */
  readAddressByte(): number {
    this.low = false;
    const value = this.address >> 8;
    this.address = ((this.address & 0xFF) << 8) | (this.address & 0xFF);
    return value;
  }

  /** A write of data, which a GROM ignores but which counts as an access. */
  writeData(): void {
    this.low = false;
    this.fetch();
  }

  writeAddressByte(value: number): void {
    this.address = ((this.address << 8) | (value & 0xFF)) & 0xFFFF;
    this.low = !this.low;
    if (!this.low) this.fetch();
  }

  /** The counter, not the contents: those belong to the console and cartridge. */
  saveState(w: StateSink): void { w.u16(this.address); w.u8(this.buffer); w.bool(this.low); }
  loadState(r: StateSource): void { this.address = r.u16(); this.buffer = r.u8(); this.low = r.bool(); }
}
