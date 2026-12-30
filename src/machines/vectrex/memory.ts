/**
 * Vectrex memory map (plan §1, from the repair manual's decode gates):
 *
 *   0000-7FFF  cartridge (/CART); an empty slot is open bus
 *   8000-BFFF  nothing on the board; a 48K cart may decode it
 *   C000-C7FF  open bus
 *   C800-CFFF  1K RAM, seen twice
 *   D000-D7FF  the VIA, its 16 registers repeating
 *   D800-DFFF  RAM and the VIA both selected: a write goes to both, a read
 *              returns RAM ANDed with the VIA (bus contention; UNVERIFIED)
 *   E000-FFFF  system ROM: Mine Storm, then the executive
 *
 * Open bus is the last byte the data bus carried, not $FF: Mine Storm reads
 * it with no cart fitted. The machine's bus hooks keep `lastBus` current
 * (reads and writes, dead cycles included).
 */

import type { IMachineMemory } from '@/machines/machine.ts';
import { VectrexCartridge } from './cartridge.ts';
import { VECTREX_RAM_SIZE, VECTREX_ROM_BASE, VECTREX_ROM_SIZE } from './constants.ts';

export class VectrexMemory implements IMachineMemory {
  readonly ram = new Uint8Array(VECTREX_RAM_SIZE);
  readonly rom = new Uint8Array(VECTREX_ROM_SIZE);
  readonly cart = new VectrexCartridge();
  /** The last byte on the data bus. */
  lastBus = 0xFF;

  /** VIA register hooks, given the register number (0-15). */
  viaRead: (reg: number) => number = () => 0xFF;
  viaWrite: (reg: number, val: number) => void = () => {};
  /** Side-effect-free VIA register read for the debugger. */
  viaPeek: (reg: number) => number = () => 0xFF;

  get ramBankCount(): number { return 1; }
  /** The whole 1K, as one "bank" (the debugger's bank view). */
  getRamBank(_n: number): Uint8Array { return this.ram; }

  readByte(addr: number): number {
    addr &= 0xFFFF;
    if (addr >= VECTREX_ROM_BASE) return this.rom[addr - VECTREX_ROM_BASE];
    if (addr < 0xC000) return this.cart.decodes(addr) ? this.cart.read(addr) : this.lastBus;
    if (addr < 0xC800) return this.lastBus;
    if (addr < 0xD000) return this.ram[addr & 0x3FF];
    if (addr < 0xD800) return this.viaRead(addr & 0x0F) & 0xFF;
    return this.ram[addr & 0x3FF] & this.viaRead(addr & 0x0F);
  }

  peekByte(addr: number): number {
    addr &= 0xFFFF;
    if (addr >= VECTREX_ROM_BASE) return this.rom[addr - VECTREX_ROM_BASE];
    if (addr < 0xC000) return this.cart.decodes(addr) ? this.cart.read(addr) : this.lastBus;
    if (addr < 0xC800) return this.lastBus;
    if (addr < 0xD000) return this.ram[addr & 0x3FF];
    if (addr < 0xD800) return this.viaPeek(addr & 0x0F) & 0xFF;
    return this.ram[addr & 0x3FF] & this.viaPeek(addr & 0x0F);
  }

  writeByte(addr: number, val: number): void {
    addr &= 0xFFFF;
    val &= 0xFF;
    if (addr < 0xC000) { this.cart.write(addr, val); return; }
    if (addr < 0xC800 || addr >= VECTREX_ROM_BASE) return;
    if (addr < 0xD000) { this.ram[addr & 0x3FF] = val; return; }
    if (addr >= 0xD800) this.ram[addr & 0x3FF] = val;
    this.viaWrite(addr & 0x0F, val);
  }

  readBlock(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.peekByte((addr + i) & 0xFFFF);
    return out;
  }

  snapshot(): Uint8Array { return this.readBlock(0, 0x10000); }

  /** Install the system ROM. An image shorter than 8K is the executive alone
   *  and goes at the top ($F000 for 4K); the rest reads $FF. */
  loadRom(data: Uint8Array): void {
    this.rom.fill(0xFF);
    const n = Math.min(data.length, VECTREX_ROM_SIZE);
    this.rom.set(data.subarray(data.length - n), VECTREX_ROM_SIZE - n);
  }

  /** Power-on RAM is not cleared by RESET on the board; the executive's cold
   *  start tests its own flag. A fresh machine starts zeroed. */
  reset(): void {
    this.lastBus = 0xFF;
  }
}
