/**
 * The 2600's memory map. The 6507 brings out 13 address lines, so this 8K
 * repeats through the 64K the CPU core sees:
 *
 *   A12 = 1                   the cartridge
 *   A12 = 0, A7 = 0           the TIA
 *   A12 = 0, A7 = 1, A9 = 0   the 6532's 128 bytes of RAM
 *   A12 = 0, A7 = 1, A9 = 1   the 6532's ports and timer
 *
 * So the stack page reaches both the RAM and the TIA.
 *
 * The TIA answers a read on D7 and D6 only, and an empty slot not at all. The
 * other lines keep the byte the bus last carried.
 */

import type { IMachineMemory } from '@/machines/machine.ts';
import type { M6532 } from '@/cores/m6532.ts';
import { Atari2600Cartridge } from './cartridge.ts';

const A12 = 0x1000, A9 = 0x0200, A7 = 0x0080;
/** The bits the TIA drives when it is read. */
const TIA_DRIVES = 0xC0;

export class Atari2600Memory implements IMachineMemory {
  readonly cart = new Atari2600Cartridge();
  /** The byte last on the data bus, kept by the machine's bus hooks. */
  lastBus = 0;

  /** The chips' registers, given the address (each decodes its own lines). */
  tiaRead: (addr: number) => number = () => 0;
  tiaWrite: (addr: number, value: number) => void = () => {};
  riotRead: (addr: number) => number = () => 0;
  riotWrite: (addr: number, value: number) => void = () => {};
  /** The registers as they stand, without what a read does, for the debugger. */
  tiaPeek: (addr: number) => number = () => 0;
  riotPeek: (addr: number) => number = () => 0;

  constructor(private readonly riot: M6532) {}

  get ramBankCount(): number { return 1; }
  /** All 128 bytes, as one "bank". */
  getRamBank(_n: number): Uint8Array { return this.riot.ram; }

  readByte(addr: number): number {
    const value = this.fetch(addr);
    if (this.cart.listens) this.cart.hear(addr, value, false);
    return value;
  }

  private fetch(addr: number): number {
    if ((addr & A12) !== 0) return this.cart.read(addr, this.lastBus);
    if ((addr & A7) === 0) return this.onBus(this.tiaRead(addr));
    return (addr & A9) === 0 ? this.riot.ram[addr & 0x7F] : this.riotRead(addr);
  }

  peekByte(addr: number): number {
    if ((addr & A12) !== 0) return this.cart.peek(addr, this.lastBus);
    if ((addr & A7) === 0) return this.onBus(this.tiaPeek(addr));
    return (addr & A9) === 0 ? this.riot.ram[addr & 0x7F] : this.riotPeek(addr);
  }

  /** What the CPU sees when the TIA drives `bits`. */
  private onBus(bits: number): number {
    return (bits & TIA_DRIVES) | (this.lastBus & ~TIA_DRIVES);
  }

  writeByte(addr: number, value: number): void {
    if (this.cart.listens) this.cart.hear(addr, value & 0xFF, true);
    if ((addr & A12) !== 0) this.cart.write(addr, value & 0xFF);
    else if ((addr & A7) === 0) this.tiaWrite(addr, value & 0xFF);
    else if ((addr & A9) === 0) this.riot.ram[addr & 0x7F] = value;
    else this.riotWrite(addr, value & 0xFF);
  }

  readBlock(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.peekByte((addr + i) & 0xFFFF);
    return out;
  }

  snapshot(): Uint8Array { return this.readBlock(0, 0x10000); }

  reset(): void {
    this.lastBus = 0;
    this.cart.powerOn();
  }
}
