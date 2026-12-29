/**
 * Atari 5200 memory map (Altirra Hardware Reference Manual, chapter 13).
 *
 *   0000-3FFF  RAM (16K)
 *   4000-BFFF  cartridge (cartridge-5200.ts)
 *   C000-CFFF  GTIA, repeating every 32 bytes
 *   D400-D4FF  ANTIC, repeating every 16 bytes
 *   E800-EFFF  POKEY, repeating every 16 bytes
 *   F800-FFFF  BIOS (2K): character set, then code
 *
 * Nothing answers anywhere else, and those reads return $FF. The chips are the
 * computers' own at other addresses, so an access is handed to the machine
 * under the address the 400/800 has that register at ($D0xx, $D2xx, $D4xx) and
 * one register decode serves both.
 */

import { AtariCartridge, type Atari5200CartType } from './cartridge.ts';
import { parse5200Cartridge } from './cartridge-5200.ts';
import { AtariMemory } from './memory.ts';
import { ATARI_5200_BIOS_SIZE } from './models.ts';

const RAM_SIZE = 0x4000;
const CART_BASE = 0x4000;
const CART_END = 0xC000;
const BIOS_BASE = 0xF800;

/** The 400/800 address of the register at a 5200 address, or -1 for none. */
function computerAddress(addr: number): number {
  if (addr >= 0xC000 && addr < 0xD000) return 0xD000 | (addr & 0x1F);
  if (addr >= 0xD400 && addr < 0xD500) return addr;
  if (addr >= 0xE800 && addr < 0xF000) return 0xD200 | (addr & 0x0F);
  return -1;
}

export class Atari5200Memory extends AtariMemory {
  constructor() {
    super({ ramSize: RAM_SIZE, xl: false, builtinBasic: false, osSize: ATARI_5200_BIOS_SIZE });
  }

  override get osBase(): number { return BIOS_BASE; }

  /** Everything but the chips. */
  private fetch(addr: number, sideEffects: boolean): number {
    if (addr < CART_BASE) return this.ram[addr];
    if (addr >= BIOS_BASE) return this.osRom[addr - BIOS_BASE];
    if (addr >= CART_END || this.cart === null) return 0xFF;
    const v = this.cart.read(addr, sideEffects);
    return v >= 0 ? v : 0xFF;
  }

  override readByte(addr: number): number {
    addr &= 0xFFFF;
    const reg = computerAddress(addr);
    if (reg < 0) return this.fetch(addr, true);
    const v = this.ioRead(reg);
    return v >= 0 ? v & 0xFF : 0xFF;
  }

  override peekByte(addr: number): number {
    addr &= 0xFFFF;
    const reg = computerAddress(addr);
    if (reg < 0) return this.fetch(addr, false);
    const v = this.ioPeek(reg);
    return v >= 0 ? v & 0xFF : 0xFF;
  }

  override writeByte(addr: number, val: number): void {
    addr &= 0xFFFF;
    if (addr < CART_BASE) { this.ram[addr] = val; return; }
    if (addr < CART_END) {
      // Any access to its hot spots switches a Bounty Bob board. The Super
      // Cart's answer to reads only.
      if (this.cart?.type === 'a52-bb40') this.cart.read(addr);
      return;
    }
    const reg = computerAddress(addr);
    if (reg >= 0) this.ioWrite(reg, val & 0xFF);
  }

  override readRam(addr: number): number {
    addr &= 0xFFFF;
    return computerAddress(addr) >= 0 ? 0xFF : this.fetch(addr, true);
  }

  override snapshot(): Uint8Array {
    const out = new Uint8Array(0x10000);
    for (let a = 0; a < 0x10000; a++) out[a] = computerAddress(a) >= 0 ? 0xFF : this.fetch(a, false);
    return out;
  }

  /** Insert a 5200 cartridge: a raw dump or a `.car` image. */
  override insertCart(data: Uint8Array): boolean {
    const parsed = parse5200Cartridge(data);
    if ('error' in parsed) {
      this.cartError = parsed.error;
      return false;
    }
    this.cart = new AtariCartridge(parsed.type satisfies Atari5200CartType, parsed.image);
    this.cartError = '';
    return true;
  }
}
