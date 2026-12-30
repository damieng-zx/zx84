/**
 * Osborne 1 memory: 64K of RAM, a 4K ROM, and one more 16K × 1 RAM chip that
 * holds the "dim" attribute of the screen.
 *
 * Two flip-flops choose what the CPU sees (sheets 3 and 4 of the schematic;
 * io.ts has the ports that set them):
 *
 *   ROM mode   0000-1FFF the ROM, twice; 2000-3FFF the I/O chips; RAM above.
 *              Writes below 2000 are lost.
 *   RAM mode   64K of RAM
 *   BIT 9      C000-FFFF go to the dim chip instead of RAM, in either mode.
 *
 * The dim chip is one bit wide, on D7, and the other bits read 1. A stored 1 is
 * normal brightness and 0 is dim (the signal is DIM*). The manual's memory map
 * shows BIT 9 only at F000-FFFF, the screen; the schematic swaps the column
 * strobe of the whole top 16K, and that is followed here.
 */

import type { IMachineMemory } from '@/machines/machine.ts';
import { OSB_DIM_BASE, OSB_IO_BASE, OSB_IO_END, OSB_ROM_SIZE, OSB_VIDEO_BASE } from './constants.ts';

/** The chips at 2000-3FFF (io.ts). */
export interface OsborneIoSpace {
  read(addr: number): number;
  /** As `read`, without the side effects. */
  peek(addr: number): number;
  write(addr: number, val: number): void;
}

export class OsborneMemory implements IMachineMemory {
  private rom = new Uint8Array(OSB_ROM_SIZE).fill(0xFF);
  private readonly ram = new Uint8Array(0x10000);
  /** The dim chip, each bit held as D7 of a byte. */
  private readonly dim = new Uint8Array(0x10000 - OSB_DIM_BASE);

  /** ROM and I/O below 4000. */
  romMode = true;
  /** The dim chip answers at C000-FFFF. */
  bit9 = false;

  constructor(private readonly io: OsborneIoSpace) {}

  /** Install the monitor ROM. A short image leaves the rest reading FF. */
  loadROM(data: Uint8Array): void {
    const rom = new Uint8Array(OSB_ROM_SIZE).fill(0xFF);
    rom.set(data.subarray(0, OSB_ROM_SIZE));
    this.rom = rom;
  }

  /** Live views for the debug panes and the video. */
  getRom(): Uint8Array { return this.rom; }
  getRam(): Uint8Array { return this.ram; }
  getDim(): Uint8Array { return this.dim; }
  /** The 128 × 32 page of character codes. */
  getVram(): Uint8Array { return this.ram.subarray(OSB_VIDEO_BASE); }
  /** The dim bits that go with {@link getVram}, on D7. */
  getVramDim(): Uint8Array { return this.dim.subarray(OSB_VIDEO_BASE - OSB_DIM_BASE); }

  // ── IMachineMemory ───────────────────────────────────────────────────────

  readByte(addr: number): number {
    addr &= 0xFFFF;
    if (this.romMode && addr < OSB_IO_END) {
      return addr < OSB_IO_BASE ? this.rom[addr & (OSB_ROM_SIZE - 1)] : this.io.read(addr);
    }
    if (this.bit9 && addr >= OSB_DIM_BASE) return this.dim[addr - OSB_DIM_BASE] | 0x7F;
    return this.ram[addr];
  }

  /** As readByte, without the I/O chips' read side effects. */
  peekByte(addr: number): number {
    addr &= 0xFFFF;
    if (this.romMode && addr >= OSB_IO_BASE && addr < OSB_IO_END) return this.io.peek(addr);
    return this.readByte(addr);
  }

  writeByte(addr: number, val: number): void {
    addr &= 0xFFFF;
    if (this.romMode && addr < OSB_IO_END) {
      if (addr >= OSB_IO_BASE) this.io.write(addr, val & 0xFF);
      return;
    }
    if (this.bit9 && addr >= OSB_DIM_BASE) this.dim[addr - OSB_DIM_BASE] = val & 0x80;
    else this.ram[addr] = val;
  }

  readBlock(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.peekByte(addr + i);
    return out;
  }

  snapshot(): Uint8Array { return this.readBlock(0, 0x10000); }

  /** One bank: the whole 64K of RAM, whatever is switched over it. */
  getRamBank(_n: number): Uint8Array { return this.ram; }
  readonly ramBankCount = 1;

  /** Power on: ROM mode, BIT 9 off. The RAM starts clear and at normal
   *  brightness; real chips wake up holding anything, and the ROM clears the
   *  screen before it is seen. */
  reset(): void {
    this.romMode = true;
    this.bit9 = false;
    this.ram.fill(0);
    this.dim.fill(0x80);
  }
}
