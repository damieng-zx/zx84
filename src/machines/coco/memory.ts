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

import { SamMemory } from '@/machines/shared/sam/memory.ts';
export { CART_WINDOW } from '@/machines/shared/sam/memory.ts';
import { COCO_BASIC_BASE, COCO_CART_BASE, COCO_EXTBASIC_BASE, COCO_ROM_CHIP_SIZE } from './constants.ts';

export class CocoMemory extends SamMemory {
  readonly ram = new Uint8Array(0x10000);
  /** Extended Color BASIC at $8000 and Color BASIC at $A000; an absent chip
   *  reads $FF (Color BASIC looks for Extended BASIC's "EX" at $8000). */
  readonly extBasicRom = new Uint8Array(COCO_ROM_CHIP_SIZE).fill(0xFF);
  readonly basicRom = new Uint8Array(COCO_ROM_CHIP_SIZE).fill(0xFF);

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
