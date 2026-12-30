/**
 * ColecovisionMemory — 8KB BIOS, 1KB work RAM, an optional RAM expansion and
 * the cartridge.
 *
 *   0x0000–0x1FFF   8KB BIOS ROM
 *   0x2000–0x5FFF   expansion connector, empty on a plain console (0xFF)
 *   0x6000–0x7FFF   the 1KB of RAM, mirrored through the whole 8KB window
 *   0x8000–0xFFFF   32KB cartridge window (empty → 0xFF)
 *
 * Two expansions can take the connector:
 *
 *   ram24k  0x2000–0x7FFF is one run of RAM in place of the console's 1KB,
 *           from power-on: what a cartridge finds on an Adam.
 *   sgm     the Super Game Module's 32KB, off at power-on. Port 0x53 bit 0
 *           puts it at 0x2000–0x7FFF, and port 0x7F bit 1 clear puts it at
 *           0x0000–0x1FFF in place of the BIOS.
 *
 * The cartridge port enables the window as four separate 8KB sections, each a
 * chip select of its own, so a cartridge with less than 32KB leaves its other
 * sections empty rather than repeating. A larger one is a MegaCart: its last
 * 16KB bank is fixed at 0x8000, and a read of 0xFFC0–0xFFFF chooses the one at
 * 0xC000 by the low bits of the address, as many as the board has banks.
 */

import type { IMachineMemory } from '@/machines/machine.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { MAX_CARTRIDGE, MEGACART_BANK } from './cartridge.ts';

const BIOS_SIZE = 0x2000;       // 8KB BIOS
const RAM_BASE = 0x6000;
const RAM_SIZE = 0x0400;        // 1KB work RAM
const EXPANSION_BASE = 0x2000;
const CART_BASE = 0x8000;
const CART_SWITCHED = 0xC000;
/** Reads from here up choose a MegaCart's bank. */
const MEGACART_SELECT = 0xFFC0;
/** The cartridge window, 32KB at 0x8000–0xFFFF. */
const CART_WINDOW = 0x8000;

/** What is on the expansion connector, in the order a snapshot numbers them. */
export const EXPANSIONS = ['none', 'ram24k', 'sgm'] as const;
export type Expansion = typeof EXPANSIONS[number];

export class ColecovisionMemory implements IMachineMemory {
  /** 8KB BIOS ROM mapped at 0x0000. */
  private rom = new Uint8Array(BIOS_SIZE);

  /** 1KB work RAM (one mirror of it lives at 0x6000). */
  private readonly ram = new Uint8Array(RAM_SIZE);

  private _expansion: Expansion = 'none';
  /** The expansion's RAM by CPU address: 32KB, of which the 24K RAM uses all
   *  but the first 8KB. */
  private readonly expansionRam = new Uint8Array(CART_BASE);
  /** The expansion's RAM answers at 0x2000–0x7FFF. */
  private upperRam = false;
  /** The Super Game Module's RAM answers at 0x0000–0x1FFF, not the BIOS. */
  private lowerRam = false;

  /** The whole cartridge image (empty with nothing in the slot). */
  private image = new Uint8Array(0);
  /** The two 16KB halves of the cartridge window (0xFF where empty). */
  private cartLow = new Uint8Array(MEGACART_BANK).fill(0xFF);
  private cartHigh = new Uint8Array(MEGACART_BANK).fill(0xFF);
  /** A MegaCart's bank count less one, or 0 for a cartridge without banks. */
  private bankMask = 0;
  private _cartBank = 0;

  /** Bytes of cartridge in the slot (0 = empty). */
  get cartSize(): number { return this.image.length; }
  /** 16KB banks on a MegaCart; 0 for a cartridge without banks. */
  get cartBanks(): number { return this.bankMask === 0 ? 0 : this.bankMask + 1; }
  /** The MegaCart bank at 0xC000. */
  get cartBank(): number { return this._cartBank; }

  /** Install the BIOS image (clamped/padded to 8KB) — this is the only ROM. */
  loadROM(data: Uint8Array): void {
    this.rom = new Uint8Array(BIOS_SIZE);
    this.rom.set(data.subarray(0, BIOS_SIZE));
  }

  /** Live 8KB BIOS view (debug/memory viewer). */
  getRom(): Uint8Array { return this.rom; }

  // ── Expansion ────────────────────────────────────────────────────────────

  get expansion(): Expansion { return this._expansion; }
  /** Whether the expansion's RAM is in place of the console's 1KB. */
  get expansionRamIn(): boolean { return this.upperRam; }
  /** Whether the Super Game Module's RAM is in place of the BIOS. */
  get biosReplaced(): boolean { return this.lowerRam; }

  /** Fit an expansion, empty and as it is at power-on. */
  setExpansion(expansion: Expansion): void {
    if (expansion === this._expansion) return;
    this._expansion = expansion;
    this.resetExpansion();
  }

  private resetExpansion(): void {
    this.expansionRam.fill(0);
    this.upperRam = this._expansion === 'ram24k';
    this.lowerRam = false;
  }

  /** The Super Game Module's port 0x53. */
  writeRamSwitch(val: number): void {
    if (this._expansion === 'sgm') this.upperRam = (val & 0x01) !== 0;
  }

  /** The Super Game Module's port 0x7F. */
  writeBiosSwitch(val: number): void {
    if (this._expansion === 'sgm') this.lowerRam = (val & 0x02) === 0;
  }

  // ── Cartridge ────────────────────────────────────────────────────────────

  /** Put a cartridge in (see `cartridgeImage` for the sizes there are). A reset
   *  afterwards lets the BIOS hand control to it. */
  insertCartridge(data: Uint8Array): void {
    this.image = data.slice(0, MAX_CARTRIDGE);
    const banks = this.image.length / MEGACART_BANK;
    this.bankMask = this.image.length > CART_WINDOW ? banks - 1 : 0;
    if (this.bankMask > 0) {
      this.cartLow = this.image.subarray(this.bankMask * MEGACART_BANK);
    } else {
      const window = new Uint8Array(CART_WINDOW).fill(0xFF);
      window.set(this.image);
      this.cartLow = window.subarray(0, MEGACART_BANK);
      this.cartHigh = window.subarray(MEGACART_BANK);
    }
    this.selectBank(0);
  }

  /** Remove any mounted cartridge (window reads 0xFF again). */
  removeCartridge(): void { this.insertCartridge(new Uint8Array(0)); }

  private selectBank(bank: number): void {
    this._cartBank = bank & this.bankMask;
    if (this.bankMask === 0) return;
    const start = this._cartBank * MEGACART_BANK;
    this.cartHigh = this.image.subarray(start, start + MEGACART_BANK);
  }

  /** The mounted cartridge's bytes. */
  cartridgeBytes(): Uint8Array { return this.image.slice(); }

  // ── Snapshot state: the RAM and the cartridge ────────────────────────────

  saveState(w: StateWriter): void {
    w.u8(EXPANSIONS.indexOf(this._expansion));
    w.bool(this.upperRam);
    w.bool(this.lowerRam);
    w.raw(this.ram);
    if (this._expansion !== 'none') w.raw(this.expansionRam);
    w.bytes(this.image);
    w.u8(this._cartBank);
  }

  loadState(r: StateReader): void {
    const expansion = EXPANSIONS[r.u8()];
    if (expansion === undefined) throw new Error('unknown memory expansion');
    this._expansion = expansion;
    this.upperRam = r.bool();
    this.lowerRam = r.bool();
    r.rawInto(this.ram);
    if (expansion !== 'none') r.rawInto(this.expansionRam);
    this.insertCartridge(r.bytes(MAX_CARTRIDGE));
    this.selectBank(r.u8());
  }

  // ── IMachineMemory ───────────────────────────────────────────────────────

  /** A CPU read: like {@link readByte}, but a MegaCart's select addresses
   *  switch its bank. */
  cpuRead(addr: number): number {
    if (addr >= MEGACART_SELECT && this.bankMask > 0) this.selectBank(addr);
    return this.readByte(addr);
  }

  /** What the CPU would read, with no side effect. */
  readByte(addr: number): number {
    addr &= 0xFFFF;
    if (addr >= CART_SWITCHED) return this.cartHigh[addr - CART_SWITCHED];
    if (addr >= CART_BASE) return this.cartLow[addr - CART_BASE];
    if (addr < BIOS_SIZE) return this.lowerRam ? this.expansionRam[addr] : this.rom[addr];
    if (this.upperRam) return this.expansionRam[addr];
    if (addr >= RAM_BASE) return this.ram[addr & (RAM_SIZE - 1)];
    return 0xFF;   // the expansion connector with nothing answering
  }

  writeByte(addr: number, val: number): void {
    addr &= 0xFFFF;
    // The ROM, the cartridge and an empty expansion range ignore writes.
    if (addr >= CART_BASE) return;
    if (addr < BIOS_SIZE) {
      if (this.lowerRam) this.expansionRam[addr] = val;
    } else if (this.upperRam) this.expansionRam[addr] = val;
    else if (addr >= RAM_BASE) this.ram[addr & (RAM_SIZE - 1)] = val;
  }

  readBlock(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.readByte((addr + i) & 0xFFFF);
    return out;
  }

  /** Fresh 64KB copy of the address space (debug/snapshot). */
  snapshot(): Uint8Array {
    const out = new Uint8Array(0x10000);
    out.set(this.lowerRam ? this.expansionRam.subarray(0, BIOS_SIZE) : this.rom, 0);
    if (this.upperRam) {
      out.set(this.expansionRam.subarray(EXPANSION_BASE), EXPANSION_BASE);
    } else {
      out.fill(0xFF, EXPANSION_BASE, RAM_BASE);
      for (let addr = RAM_BASE; addr < CART_BASE; addr += RAM_SIZE) out.set(this.ram, addr);
    }
    out.set(this.cartLow, CART_BASE);
    out.set(this.cartHigh, CART_SWITCHED);
    return out;
  }

  /** The RAM in use: the console's 1KB, the 24KB at 0x2000, or all 32KB of a
   *  Super Game Module that has been switched in. */
  getRamBank(_n: number): Uint8Array {
    if (this._expansion === 'ram24k') return this.expansionRam.subarray(EXPANSION_BASE);
    return this.upperRam || this.lowerRam ? this.expansionRam : this.ram;
  }

  readonly ramBankCount = 1;

  /** Fresh copy of the RAM — where a running game keeps its variables. */
  ramSnapshot(): Uint8Array { return this.getRamBank(0).slice(); }

  /** Power off and on: the RAM is lost and the switches go back. */
  reset(): void {
    this.ram.fill(0);
    this.resetExpansion();
    this.selectBank(0);
  }
}
