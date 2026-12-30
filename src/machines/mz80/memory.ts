/**
 * MZ-80K memory decode.
 *
 *   0000-0FFF  monitor ROM
 *   1000-CFFF  RAM: 48K, the most the board takes
 *   D000-DFFF  video RAM: 1K (two 2114s), 40 × 25 character codes and 24 spare
 *              bytes. The chips see only A0-A9, so it repeats.
 *   E000-E00B  the 8255, the 8253 and the tempo/sound latch (board.ts)
 *   F000-F3FF  a floppy interface's ROM, when one is fitted
 *
 * Nothing drives the bus elsewhere: it reads 0xFF. The monitor's FD command
 * looks at F000 and gives up unless it reads 0.
 */

import type { IMachineMemory } from '@/machines/machine.ts';
import type { Mz80Board } from './board.ts';
import {
  MZ80_IO_BASE, MZ80_IO_END, MZ80_RAM_BASE, MZ80_RAM_SIZE, MZ80_ROM_SIZE, MZ80_VRAM_BASE,
} from './constants.ts';

export class Mz80Memory implements IMachineMemory {
  private readonly rom = new Uint8Array(MZ80_ROM_SIZE).fill(0xFF);
  private readonly ram = new Uint8Array(MZ80_RAM_SIZE);
  private readonly vram: Uint8Array;
  private readonly vramMask: number;

  constructor(private readonly board: Mz80Board, vramSize: number) {
    this.vram = new Uint8Array(vramSize);
    this.vramMask = vramSize - 1;
  }

  /** Install the monitor ROM. A short image leaves the rest reading 0xFF. */
  loadROM(data: Uint8Array): void {
    this.rom.fill(0xFF);
    this.rom.set(data.subarray(0, MZ80_ROM_SIZE));
  }

  /** Live views for the video and the debug panes. */
  getRom(): Uint8Array { return this.rom; }
  getVram(): Uint8Array { return this.vram; }
  getRam(): Uint8Array { return this.ram; }

  /** RAM, then video RAM, as they lie in the map. */
  ramSnapshot(): Uint8Array {
    const out = new Uint8Array(this.ram.length + this.vram.length);
    out.set(this.ram);
    out.set(this.vram, this.ram.length);
    return out;
  }

  // ── IMachineMemory ───────────────────────────────────────────────────────

  readByte(addr: number): number { return this.fetch(addr & 0xFFFF, false); }
  peekByte(addr: number): number { return this.fetch(addr & 0xFFFF, true); }

  private fetch(addr: number, peek: boolean): number {
    if (addr < MZ80_RAM_BASE) return this.rom[addr];
    if (addr < MZ80_VRAM_BASE) return this.ram[addr - MZ80_RAM_BASE];
    if (addr < MZ80_IO_BASE) return this.vram[addr & this.vramMask];
    if (addr < MZ80_IO_END) return this.board.read(addr, peek);
    return 0xFF;
  }

  writeByte(addr: number, val: number): void {
    addr &= 0xFFFF;
    if (addr < MZ80_RAM_BASE) return;
    if (addr < MZ80_VRAM_BASE) this.ram[addr - MZ80_RAM_BASE] = val;
    else if (addr < MZ80_IO_BASE) this.vram[addr & this.vramMask] = val;
    else if (addr < MZ80_IO_END) this.board.write(addr, val & 0xFF);
  }

  readBlock(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.peekByte(addr + i);
    return out;
  }

  snapshot(): Uint8Array { return this.readBlock(0, 0x10000); }

  getRamBank(_n: number): Uint8Array { return this.ram; }
  readonly ramBankCount = 1;

  /** Power-on: RAM comes up holding anything; zeros stand in for it. */
  reset(): void {
    this.ram.fill(0);
    this.vram.fill(0);
  }
}
