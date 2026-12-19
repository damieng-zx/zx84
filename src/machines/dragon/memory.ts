import type { Mc6883 } from '@/cores/mc6883.ts';
import { crc32 } from '@/machines/shared/state-io.ts';
import { SamMemory } from '@/machines/shared/sam/memory.ts';

/** A 16 KiB cartridge and a system ROM can have the same extension. */
export function dragonRomModel(data: Uint8Array): 'dragon32' | 'dragon64' | null {
  if (data.length === 0x4000 && crc32(data) === 0xE3879310) return 'dragon32';
  if (data.length === 0x8000 && crc32(data.subarray(0, 0x4000)) === 0x60A4634C
      && crc32(data.subarray(0x4000)) === 0x17893A42) return 'dragon64';
  return null;
}

/** A PC-Dragon DGN cartridge prepends $A1 and a cassette name record
 * with both execution and load addresses at the cartridge base. */
export function dragonCartridgeRom(data: Uint8Array, name: string): Uint8Array {
  if (/\.dgn$/i.test(name) && data[0] === 0xA1 && data[9] === 2
      && data[12] === 0xC0 && data[13] === 0 && data[14] === 0xC0 && data[15] === 0) {
    return data.subarray(16);
  }
  return data;
}

/** Unexpanded Dragon 32. Only A0–A14 reach physical RAM. The ROM and
 * cartridge retain their selects even with TY set (Dragon hardware notes,
 * https://www.6809.org.uk/dragon/hardware.shtml). On an upper write with
 * TY set the selected ROM drives the data copied into the low RAM alias. */
export class DragonMemory extends SamMemory {
  readonly ram: Uint8Array;
  readonly rom: Uint8Array;
  constructor(sam: Mc6883, expanded = false) {
    super(sam);
    this.ram = new Uint8Array(expanded ? 0x10000 : 0x8000);
    this.rom = new Uint8Array(expanded ? 0x8000 : 0x4000).fill(0xFF);
  }

  get romOffset(): number { return 0; }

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
