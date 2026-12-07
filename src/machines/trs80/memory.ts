/**
 * TRS-80 Model I memory decode (no Expansion Interface):
 *
 *   0000-2FFF  Level II BASIC ROM (three 4K ROMs)
 *   3000-37FF  nothing fitted: reads 0xFF. With the Expansion Interface the
 *              0x37E0-0x37EF registers live here (plan phase 3); the ROM reads
 *              0x37EC at power-up and, seeing 0xFF, skips the disk boot.
 *   3800-3BFF  keyboard (A0-A7 select rows; see keyboard.ts). The Technical
 *              Reference Handbook decodes 3800-38FF; MAME mirrors it through
 *              3BFF, and nothing else is there to tell them apart.
 *   3C00-3FFF  video RAM, 1K, seven bits wide (see video.ts)
 *   4000-7FFF  16K RAM; above it nothing answers (reads 0xFF), which is how
 *              the ROM's MEMORY SIZE probe finds the top.
 *
 * Writes to ROM, the keyboard and empty space are dropped.
 */

import type { IMachineMemory } from '@/machines/machine.ts';
import {
  TRS80_KEYBOARD_BASE, TRS80_M1_RAM_SIZE, TRS80_M1_ROM_SIZE, TRS80_RAM_BASE, TRS80_VIDEO_BASE,
} from './constants.ts';
import type { Trs80Keyboard } from './keyboard.ts';
import { storeVideoByte } from './video.ts';

export class Trs80Memory implements IMachineMemory {
  private rom = new Uint8Array(TRS80_M1_ROM_SIZE).fill(0xFF);
  private readonly vram = new Uint8Array(0x400);
  private readonly ram = new Uint8Array(TRS80_M1_RAM_SIZE);

  constructor(private readonly keyboard: Trs80Keyboard) {}

  /** Install the Level II ROM. A short image leaves the rest reading 0xFF,
   *  as an empty socket does. */
  loadROM(data: Uint8Array): void {
    const rom = new Uint8Array(TRS80_M1_ROM_SIZE).fill(0xFF);
    rom.set(data.subarray(0, Math.min(data.length, TRS80_M1_ROM_SIZE)));
    this.rom = rom;
  }

  /** Live views for the debug panes. */
  getRom(): Uint8Array { return this.rom; }
  getVram(): Uint8Array { return this.vram; }
  getRam(): Uint8Array { return this.ram; }

  /** Video RAM then RAM, for the RAM dump. */
  ramSnapshot(): Uint8Array {
    const out = new Uint8Array(this.vram.length + this.ram.length);
    out.set(this.vram, 0);
    out.set(this.ram, this.vram.length);
    return out;
  }

  // ── IMachineMemory ───────────────────────────────────────────────────────

  readByte(addr: number): number {
    addr &= 0xFFFF;
    if (addr >= TRS80_RAM_BASE) {
      const off = addr - TRS80_RAM_BASE;
      return off < this.ram.length ? this.ram[off] : 0xFF;
    }
    if (addr < TRS80_M1_ROM_SIZE) return this.rom[addr];
    if (addr >= TRS80_VIDEO_BASE) return this.vram[addr - TRS80_VIDEO_BASE];
    if (addr >= TRS80_KEYBOARD_BASE) return this.keyboard.read(addr);
    return 0xFF;
  }

  /** Keyboard reads have no side effects, so inspection reads the same. */
  peekByte(addr: number): number { return this.readByte(addr); }

  writeByte(addr: number, val: number): void {
    addr &= 0xFFFF;
    if (addr >= TRS80_RAM_BASE) {
      const off = addr - TRS80_RAM_BASE;
      if (off < this.ram.length) this.ram[off] = val & 0xFF;
      return;
    }
    if (addr >= TRS80_VIDEO_BASE) this.vram[addr - TRS80_VIDEO_BASE] = storeVideoByte(val);
  }

  readBlock(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.peekByte((addr + i) & 0xFFFF);
    return out;
  }

  snapshot(): Uint8Array {
    const out = new Uint8Array(0x10000);
    for (let i = 0; i < 0x10000; i++) out[i] = this.peekByte(i);
    return out;
  }

  /** One bank: the 16K of RAM. Video RAM is a Memory-pane region. */
  getRamBank(_n: number): Uint8Array { return this.ram; }

  readonly ramBankCount = 1;

  /** Power-on video RAM is whatever the chips wake up holding; spaces stand in
   *  for it (a stored 0x00 could not exist: the bit-6 rule makes it 0x40). */
  reset(): void {
    this.vram.fill(0x20);
    this.ram.fill(0);
  }
}
