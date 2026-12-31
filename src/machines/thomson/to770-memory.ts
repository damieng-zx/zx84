/**
 * The TO7/70's address space.
 *
 *   0000-3FFF  cartridge; a write to 0000-1FFF picks its bank by the low two
 *              address bits
 *   4000-5FFF  video RAM: the pixel plane or the colour plane, chosen by the
 *              MC6846's P0 (1 = pixels)
 *   6000-9FFF  16K RAM
 *   A000-DFFF  a 16K bank of RAM, chosen by PB3-PB7 of the system PIA
 *   E000-E7BF  disk controller ROM, when it is fitted
 *   E7C0-E7FF  devices
 *   E800-FFFF  monitor ROM; the first 2K is the MC6846's own
 *
 * Each group of RAM chips has its own select line, low to select: PB3 for bank
 * 0, PB4 for bank 1 and PB5 for the 64K extension, which takes its bank number
 * from PB7 and PB6 (that way round). Until the monitor sets the PIA up there is no bank at all.
 */

import { crc32 } from '@/machines/shared/state-io.ts';
import { PLANE_SIZE, ThomsonMemory } from './memory.ts';

/** The MC6846's 2K, then the 4K monitor ROM. */
export const TO770_ROM_SIZE = 0x1800;
export const TO770_ROM_CRC = 0x89518862;

const IO_BASE = 0xE7C0;
/** `ram` after the planes: 6000-9FFF, then the two banks. */
const FIXED_OFFSET = PLANE_SIZE * 2 - 0x6000;
const BANKS_OFFSET = PLANE_SIZE * 2 + 0x4000 - 0xA000;
/** Banks at A000 without the extension. */
const OWN_BANKS = 2;

export function isTo770Rom(data: Uint8Array): boolean {
  return data.length === TO770_ROM_SIZE && crc32(data) === TO770_ROM_CRC;
}

export class To770Memory extends ThomsonMemory {
  readonly diskRomBase = 0xE000;
  /** The bank at A000, or -1 where no RAM answers. */
  bank = -1;

  constructor() { super(0x10000, TO770_ROM_SIZE); }

  /** Follow the PIA's port B pins. */
  selectBank(portB: number): void {
    this.bank = (portB & 0x08) === 0 ? 0
      : (portB & 0x10) === 0 ? 1
      : (portB & 0x20) === 0 && this.extension.fitted ? OWN_BANKS + (portB >> 7 | (portB >> 5 & 2))
      : -1;
  }

  private read(addr: number): number {
    if (addr < 0x4000) return this.cartridge.read(addr);
    if (addr < 0x6000) return this.ram[this.videoOffset + addr - 0x4000];
    if (addr < 0xA000) return this.ram[FIXED_OFFSET + addr];
    if (addr < 0xE000) {
      const { bank } = this;
      if (bank < 0) return 0xFF;
      return bank < OWN_BANKS
        ? this.ram[BANKS_OFFSET + bank * 0x4000 + addr] : this.extension.read(bank - OWN_BANKS, addr - 0xA000);
    }
    if (addr >= 0xE800) return this.rom[addr - 0xE800];
    return this.diskRom && addr < IO_BASE ? this.diskRom[addr - this.diskRomBase] : 0xFF;
  }

  readByte(addr: number): number {
    addr &= 0xFFFF;
    return (addr & 0xFFC0) === IO_BASE ? this.io.read(addr & 0x3F) & 0xFF : this.read(addr);
  }

  peekByte(addr: number): number {
    addr &= 0xFFFF;
    return (addr & 0xFFC0) === IO_BASE ? this.io.peek(addr & 0x3F) & 0xFF : this.read(addr);
  }

  writeByte(addr: number, value: number): void {
    addr &= 0xFFFF;
    if (addr < 0x4000) {
      if (addr < 0x2000) this.cartridge.select(addr);
    } else if (addr < 0x6000) {
      this.beforeVideoWrite();
      this.ram[this.videoOffset + addr - 0x4000] = value;
    } else if (addr < 0xA000) {
      this.ram[FIXED_OFFSET + addr] = value;
    } else if (addr < 0xE000) {
      const { bank } = this;
      if (bank >= OWN_BANKS) this.extension.write(bank - OWN_BANKS, addr - 0xA000, value);
      else if (bank >= 0) this.ram[BANKS_OFFSET + bank * 0x4000 + addr] = value;
    } else if ((addr & 0xFFC0) === IO_BASE) {
      this.io.write(addr & 0x3F, value & 0xFF);
    }
  }
}
