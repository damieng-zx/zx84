/**
 * TRS-80 Color Computer (CoCo 1/2) address map, as the MC6883 SAM decodes it.
 *
 *   $0000-$7FFF  RAM
 *   $8000-$9FFF  Extended Color BASIC ROM           (map type 1: RAM)
 *   $A000-$BFFF  Color BASIC ROM                    (map type 1: RAM)
 *   $C000-$FEFF  cartridge ROM (CTS), $FF when empty (map type 1: RAM)
 *   $FF00-$FF1F  PIA 0, its four registers mirrored
 *   $FF20-$FF3F  PIA 1, likewise
 *   $FF40-$FF5F  cartridge I/O (SCS): the disk controller when it is fitted
 *   $FF60-$FFBF  unused on a CoCo 1/2
 *   $FFC0-$FFDF  SAM control bits (write only)
 *   $FFE0-$FFFF  the vectors, read from the top of Color BASIC ($BFE0-$BFFF)
 *
 * The board has 64K of dynamic RAM. In map type 0 a write to the ROM space
 * reaches no RAM (Color BASIC's 64K ROM-copy trick toggles TY around each
 * byte for that reason); in map type 1 the whole $0000-$FEFF range is RAM.
 * Unmapped reads return $FF.
 *
 * Not modelled yet: the SAM's memory-size bits (the board is a 64K one and
 * uses the CPU address as is) and P1. The address decode is the board's
 * hottest path, an ordered if-chain with early returns.
 */

import type { IMachineMemory } from '@/machines/machine.ts';
import type { Mc6883 } from '@/cores/mc6883.ts';
import { COCO_BASIC_BASE, COCO_CART_BASE, COCO_EXTBASIC_BASE, COCO_ROM_CHIP_SIZE } from './constants.ts';

const BANK_SIZE = 0x4000;
/** The cartridge select covers $C000-$FEFF of a 16K window. */
export const CART_WINDOW = 0x4000;

export class CocoMemory implements IMachineMemory {
  readonly ram = new Uint8Array(0x10000);
  /** Extended Color BASIC at $8000 and Color BASIC at $A000; an absent chip
   *  reads $FF (Color BASIC looks for Extended BASIC's "EX" at $8000). */
  readonly extBasicRom = new Uint8Array(COCO_ROM_CHIP_SIZE).fill(0xFF);
  readonly basicRom = new Uint8Array(COCO_ROM_CHIP_SIZE).fill(0xFF);
  /** The cartridge's 16K window at $C000 (the top 256 bytes are the I/O
   *  page and never reach it); $FF with no cartridge in. */
  readonly cartRom = new Uint8Array(CART_WINDOW).fill(0xFF);

  /** PIA access hooks, wired by the machine. `pia*Peek` has no side effects. */
  pia0Read: (reg: number) => number = () => 0xFF;
  pia0Write: (reg: number, value: number) => void = () => {};
  pia0Peek: (reg: number) => number = () => 0xFF;
  pia1Read: (reg: number) => number = () => 0xFF;
  pia1Write: (reg: number, value: number) => void = () => {};
  pia1Peek: (reg: number) => number = () => 0xFF;
  /** The cartridge port's I/O select (SCS, $FF40-$FF5F): the disk controller
   *  when it is fitted, else nothing ($FF). */
  scsRead: (addr: number) => number = () => 0xFF;
  scsWrite: (addr: number, value: number) => void = () => {};
  scsPeek: (addr: number) => number = () => 0xFF;

  constructor(private readonly sam: Mc6883) {}

  readByte(addr: number): number {
    addr &= 0xFFFF;
    if (addr < 0x8000) return this.ram[addr];
    if (addr < 0xFF00) {
      if (this.sam.ty) return this.ram[addr];
      if (addr < COCO_BASIC_BASE) return this.extBasicRom[addr - COCO_EXTBASIC_BASE];
      if (addr < COCO_CART_BASE) return this.basicRom[addr - COCO_BASIC_BASE];
      return this.cartRom[addr - COCO_CART_BASE];
    }
    if (addr < 0xFF20) return this.pia0Read(addr & 3) & 0xFF;
    if (addr < 0xFF40) return this.pia1Read(addr & 3) & 0xFF;
    if (addr < 0xFF60) return this.scsRead(addr) & 0xFF;
    if (addr >= 0xFFE0) return this.basicRom[addr - 0xE000];
    return 0xFF;
  }

  peekByte(addr: number): number {
    addr &= 0xFFFF;
    if (addr >= 0xFF00 && addr < 0xFF20) return this.pia0Peek(addr & 3) & 0xFF;
    if (addr >= 0xFF20 && addr < 0xFF40) return this.pia1Peek(addr & 3) & 0xFF;
    if (addr >= 0xFF40 && addr < 0xFF60) return this.scsPeek(addr) & 0xFF;
    return this.readByte(addr);
  }

  writeByte(addr: number, val: number): void {
    addr &= 0xFFFF;
    if (addr < 0x8000) { this.ram[addr] = val & 0xFF; return; }
    if (addr < 0xFF00) {
      if (this.sam.ty) this.ram[addr] = val & 0xFF;
      return;
    }
    if (addr < 0xFF20) { this.pia0Write(addr & 3, val & 0xFF); return; }
    if (addr < 0xFF40) { this.pia1Write(addr & 3, val & 0xFF); return; }
    if (addr < 0xFF60) { this.scsWrite(addr, val & 0xFF); return; }
    if (addr >= 0xFFC0 && addr < 0xFFE0) this.sam.write(addr);
  }

  readBlock(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.peekByte((addr + i) & 0xFFFF);
    return out;
  }

  snapshot(): Uint8Array {
    const out = new Uint8Array(0x10000);
    for (let a = 0; a < 0x10000; a++) out[a] = this.peekByte(a);
    return out;
  }

  get ramBankCount(): number { return 0x10000 / BANK_SIZE; }

  getRamBank(n: number): Uint8Array {
    const bank = ((n % this.ramBankCount) + this.ramBankCount) % this.ramBankCount;
    return this.ram.subarray(bank * BANK_SIZE, (bank + 1) * BANK_SIZE);
  }

  reset(): void {}

  /**
   * Plug a cartridge ROM into the $C000 window. A ROM smaller than the
   * window whose size is a power of two repeats through it, as its chip's
   * unused address lines leave it; any other size reads $FF past its end.
   * Returns false for an empty image or one over 16K.
   */
  insertCartridge(data: Uint8Array): boolean {
    if (data.length === 0 || data.length > CART_WINDOW) return false;
    const pow2 = (data.length & (data.length - 1)) === 0;
    for (let i = 0; i < CART_WINDOW; i++) {
      this.cartRom[i] = pow2 ? data[i & (data.length - 1)] : i < data.length ? data[i] : 0xFF;
    }
    return true;
  }

  ejectCartridge(): void { this.cartRom.fill(0xFF); }

  /**
   * Burn a system-ROM image: Extended Color BASIC then Color BASIC (16K, the
   * `romSources` order), or Color BASIC alone (8K: a machine without
   * Extended BASIC). Returns false for any other size.
   */
  loadRom(data: Uint8Array): boolean {
    const chip = COCO_ROM_CHIP_SIZE;
    if (data.length === chip * 2) {
      this.extBasicRom.set(data.subarray(0, chip));
      this.basicRom.set(data.subarray(chip));
      return true;
    }
    if (data.length === chip) {
      this.extBasicRom.fill(0xFF);
      this.basicRom.set(data);
      return true;
    }
    return false;
  }
}
