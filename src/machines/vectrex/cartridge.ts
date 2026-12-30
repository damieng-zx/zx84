/**
 * Vectrex cartridge: a ROM image on the /CART select, $0000-$7FFF.
 *
 *  - Up to 32K: the image repeats through the window (a 4K or 8K cart's
 *    address lines above its size are not decoded).
 *  - Over 32K, up to 48K: the image sits flat from $0000, running on into
 *    $8000-$BFFF, which a few homebrew boards decode. UNVERIFIED as a
 *    standard; it is what the larger homebrew images expect.
 *  - Over 48K: two 32K banks, chosen by the level on VIA PB6 (pulled high
 *    while it is an input). PB6 high selects the second bank, as MAME's
 *    64K cart does; UNVERIFIED against hardware.
 *
 * The executive accepts a cart whose first bytes are "g GCE"; anything else
 * boots Mine Storm.
 */

import { crc32 } from '@/utils/crc32.ts';
import { VECTREX_CART_WINDOW } from './constants.ts';

const HEADER = [0x67, 0x20, 0x47, 0x43, 0x45]; // "g GCE"

/** Cartridges with RAM on the board, by the image's CRC-32. Animaction keeps its
 *  drawings in 2K at $2000-$27FF. Its image does not say so, and most carts of
 *  its size only repeat their ROM there. */
const RAM_CARTS: ReadonlySet<number> = new Set([0x9F62E167]);
const CART_RAM_BASE = 0x2000;
const CART_RAM_SIZE = 0x800;
const inCartRam = (addr: number): boolean => addr >= CART_RAM_BASE && addr < CART_RAM_BASE + CART_RAM_SIZE;

export class VectrexCartridge {
  /** The image, or null for an empty slot. */
  private data: Uint8Array | null = null;
  /** The cartridge's own RAM, or null. */
  private ram: Uint8Array | null = null;
  /** Byte offset of the selected 32K bank (banked images only). */
  private bankBase = 0;
  name = '';

  get fitted(): boolean { return this.data !== null; }
  get size(): number { return this.data?.length ?? 0; }
  get banked(): boolean { return this.size > 0xC000; }
  /** The 32K bank PB6 has selected (0 or 1; always 0 unless banked). */
  get bank(): number { return this.bankBase === 0 ? 0 : 1; }

  /** Fit `data`. Returns false (and leaves the slot as it was) for an empty
   *  or oversized image. */
  insert(data: Uint8Array, name: string): boolean {
    if (data.length === 0 || data.length > 0x10000) return false;
    this.data = data.slice();
    this.ram = RAM_CARTS.has(crc32(data)) ? new Uint8Array(CART_RAM_SIZE) : null;
    this.name = name;
    this.bankBase = 0;
    return true;
  }

  eject(): void {
    this.data = null;
    this.ram = null;
    this.name = '';
    this.bankBase = 0;
  }

  /** The executive's boot check: the image starts "g GCE". */
  get hasHeader(): boolean {
    const d = this.data;
    if (d === null || d.length < HEADER.length) return false;
    return HEADER.every((b, i) => d[i] === b);
  }

  /** The level on PB6. Only a banked cart listens. */
  setPb6(high: boolean): void {
    if (!this.banked) return;
    this.bankBase = high ? VECTREX_CART_WINDOW : 0;
  }

  /** Whether the cart drives the data bus at `addr` ($0000-$BFFF). */
  decodes(addr: number): boolean {
    const d = this.data;
    if (d === null) return false;
    if (addr < VECTREX_CART_WINDOW) return true;
    return !this.banked && d.length > VECTREX_CART_WINDOW && addr < d.length;
  }

  /** The byte at `addr`; call only where `decodes(addr)`. */
  read(addr: number): number {
    const d = this.data!;
    if (this.ram !== null && inCartRam(addr)) return this.ram[addr - CART_RAM_BASE];
    if (this.banked) return d[(this.bankBase + addr) % d.length];
    if (d.length > VECTREX_CART_WINDOW) return addr < d.length ? d[addr] : 0xFF;
    return d[addr % d.length];
  }

  /** A write to $0000-$BFFF, which only a cartridge's RAM takes. */
  write(addr: number, val: number): void {
    if (this.ram !== null && inCartRam(addr)) this.ram[addr - CART_RAM_BASE] = val;
  }

  /** The image itself, for snapshots and the debugger. */
  get image(): Uint8Array | null { return this.data; }
}
