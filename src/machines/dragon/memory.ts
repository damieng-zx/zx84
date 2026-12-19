import { crc32 } from '@/machines/shared/state-io.ts';
import { SamMemory } from '@/machines/shared/sam/memory.ts';

/** A 16 KiB cartridge and a system ROM can have the same extension. */
export function isDragonRom(data: Uint8Array): boolean {
  return data.length === 0x4000 && crc32(data) === 0xE3879310;
}

/** Unexpanded Dragon 32. Only A0–A14 reach physical RAM. The ROM and
 * cartridge retain their selects even with TY set (Dragon hardware notes,
 * https://www.6809.org.uk/dragon/hardware.shtml). On an upper write with
 * TY set the selected ROM drives the data copied into the low RAM alias. */
export class DragonMemory extends SamMemory {
  readonly ram = new Uint8Array(0x8000);
  readonly rom = new Uint8Array(0x4000).fill(0xFF);

  loadRom(data: Uint8Array): boolean {
    if (data.length !== this.rom.length) return false;
    this.rom.set(data);
    return true;
  }

  readByte(addr: number): number {
    addr &= 0xFFFF;
    if (addr < 0x8000) return this.ram[addr];
    if (addr < 0xC000) return this.rom[addr - 0x8000];
    if (addr < 0xFF00) return this.cartRom[addr - 0xC000];
    if (addr < 0xFF20) return this.pia0Read(addr & 3);
    if (addr < 0xFF40) return this.pia1Read(addr & 3);
    if (addr < 0xFF60) return this.scsRead(addr);
    if (addr >= 0xFFE0) return this.rom[addr & 0x3FFF];
    return 0xFF;
  }

  writeByte(addr: number, value: number): void {
    addr &= 0xFFFF;
    if (addr < 0x8000) { this.ram[addr] = value; return; }
    if (addr < 0xFF00) {
      if (this.sam.ty) this.ram[addr & 0x7FFF] = this.readByte(addr);
      return;
    }
    if (addr < 0xFF20) { this.pia0Write(addr & 3, value & 0xFF); return; }
    if (addr < 0xFF40) { this.pia1Write(addr & 3, value & 0xFF); return; }
    if (addr < 0xFF60) { this.scsWrite(addr, value & 0xFF); return; }
    if (addr >= 0xFFC0 && addr < 0xFFE0) this.sam.write(addr);
  }
}
