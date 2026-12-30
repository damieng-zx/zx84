/**
 * ColecovisionMemory — 8KB BIOS, 1KB work RAM, cartridge window.
 *
 * The Colecovision Z80 address space is fixed:
 *
 *   0x0000–0x1FFF   8KB BIOS ROM (read-only)
 *   0x2000–0x5FFF   expansion connector — unpopulated here, reads 0xFF
 *   0x6000–0x7FFF   the 1KB of RAM, mirrored through the whole 8KB window
 *   0x8000–0xFFFF   32KB cartridge window (empty → 0xFF)
 *
 * With the 24KB expansion fitted, 0x2000–0x7FFF is one run of RAM, which takes
 * the place of the console's own 1KB and does not repeat. That is what a
 * cartridge finds on an Adam, and it is there from power-on: nothing has to
 * switch it in, unlike the Super Game Module's (port 0x53).
 *
 * The cartridge port enables the window as four separate 8KB sections (0x8000,
 * 0xA000, 0xC000, 0xE000), each a chip select of its own, so a cartridge with
 * less than 32KB leaves its other sections empty rather than repeating.
 * Cartridges over 32KB switch banks, which is not modelled; the media service
 * refuses them.
 */

import type { IMachineMemory } from '@/machines/machine.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

const BIOS_SIZE = 0x2000;       // 8KB BIOS
const RAM_BASE = 0x6000;
const RAM_SIZE = 0x0400;        // 1KB work RAM
const EXPANSION_BASE = 0x2000;
const EXPANSION_SIZE = 0x6000;  // 24KB, 0x2000–0x7FFF
const CART_BASE = 0x8000;
/** The cartridge window, 32KB at 0x8000–0xFFFF. */
export const CART_WINDOW = 0x8000;

export class ColecovisionMemory implements IMachineMemory {
  /** 8KB BIOS ROM mapped at 0x0000. */
  private rom = new Uint8Array(BIOS_SIZE);

  /** 1KB work RAM (one mirror of it lives at 0x6000). */
  private readonly ram = new Uint8Array(RAM_SIZE);

  /** The 24KB expansion at 0x2000, or null on a plain console. */
  private expansion: Uint8Array | null = null;

  /** The 32KB view of the cartridge window (0xFF-filled when empty). */
  private cart = new Uint8Array(CART_WINDOW).fill(0xFF);

  /** Bytes of cartridge in the window (0 = empty slot). */
  cartSize = 0;

  /** Install the BIOS image (clamped/padded to 8KB) — this is the only ROM. */
  loadROM(data: Uint8Array): void {
    this.rom = new Uint8Array(BIOS_SIZE);
    this.rom.set(data.subarray(0, BIOS_SIZE));
  }

  /** Live 8KB BIOS view (debug/memory viewer). */
  getRom(): Uint8Array { return this.rom; }

  /** Whether the 24KB RAM expansion is fitted. */
  get expansionFitted(): boolean { return this.expansion !== null; }

  /** Fit (empty) or remove the RAM expansion. Refitting it changes nothing. */
  setExpansionFitted(fitted: boolean): void {
    if (fitted !== this.expansionFitted) this.expansion = fitted ? new Uint8Array(EXPANSION_SIZE) : null;
  }

  /** The RAM the CPU sees: the expansion, or the console's own 1KB. */
  private get fittedRam(): Uint8Array { return this.expansion ?? this.ram; }

  /** Mount a cartridge into the 0x8000 window. A reset afterwards lets the
   *  BIOS title screen hand control to the cart as on real hardware. */
  insertCartridge(data: Uint8Array): void {
    this.cart = new Uint8Array(CART_WINDOW).fill(0xFF);
    this.cart.set(data.subarray(0, CART_WINDOW));
    this.cartSize = Math.min(data.length, CART_WINDOW);
  }

  /** Remove any mounted cartridge (window reads 0xFF again). */
  removeCartridge(): void {
    this.cart = new Uint8Array(CART_WINDOW).fill(0xFF);
    this.cartSize = 0;
  }

  /** The mounted cartridge's bytes. */
  cartridgeBytes(): Uint8Array { return this.cart.slice(0, this.cartSize); }

  // ── Snapshot state: the RAM and the cartridge ────────────────────────────

  saveState(w: StateWriter): void {
    w.bool(this.expansionFitted);
    w.raw(this.fittedRam);
    w.bytes(this.cartridgeBytes());
  }

  loadState(r: StateReader): void {
    this.setExpansionFitted(r.bool());
    r.rawInto(this.fittedRam);
    this.insertCartridge(r.bytes(CART_WINDOW));
  }

  // ── IMachineMemory ───────────────────────────────────────────────────────

  readByte(addr: number): number {
    addr &= 0xFFFF;
    if (addr < BIOS_SIZE) return this.rom[addr];
    if (addr >= CART_BASE) return this.cart[addr - CART_BASE];
    if (this.expansion !== null) return this.expansion[addr - EXPANSION_BASE];
    if (addr >= RAM_BASE) return this.ram[(addr - RAM_BASE) & (RAM_SIZE - 1)];
    return 0xFF;   // expansion range 0x2000–0x5FFF: unpopulated
  }

  writeByte(addr: number, val: number): void {
    addr &= 0xFFFF;
    // The ROM, the cartridge and an empty expansion range ignore writes.
    if (addr < BIOS_SIZE || addr >= CART_BASE) return;
    if (this.expansion !== null) this.expansion[addr - EXPANSION_BASE] = val;
    else if (addr >= RAM_BASE) this.ram[(addr - RAM_BASE) & (RAM_SIZE - 1)] = val;
  }

  readBlock(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.readByte((addr + i) & 0xFFFF);
    return out;
  }

  /** Fresh 64KB copy of the address space (debug/snapshot). */
  snapshot(): Uint8Array {
    const out = new Uint8Array(0x10000);
    out.set(this.rom, 0);
    if (this.expansion !== null) {
      out.set(this.expansion, EXPANSION_BASE);
    } else {
      out.fill(0xFF, EXPANSION_BASE, RAM_BASE);
      for (let addr = RAM_BASE; addr < CART_BASE; addr += RAM_SIZE) out.set(this.ram, addr);
    }
    out.set(this.cart, CART_BASE);
    return out;
  }

  /** The single bank of RAM: the console's 1KB, or the 24KB expansion. */
  getRamBank(_n: number): Uint8Array { return this.fittedRam; }

  readonly ramBankCount = 1;

  /** Fresh copy of the RAM — where a running game keeps its variables. */
  ramSnapshot(): Uint8Array { return this.fittedRam.slice(); }

  reset(): void {
    this.fittedRam.fill(0);
  }
}
