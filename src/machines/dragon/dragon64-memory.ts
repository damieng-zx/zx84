/** Dragon 64 CPU view. PB2 on PIA 1 selects the BASIC chip, high
 * (also the reset pull-up) for the compatible ROM and low for the
 * relocated interpreter. See https://dragon32.info/info/memmap.html.
 * TY switches the CPU to 64K RAM except for the I/O page and vectors.
 * In the ROM map P1 selects the 32K RAM half visible at zero. */
import type { M6820 } from '@/cores/m6820.ts';
import { Mc6551 } from '@/cores/mc6551.ts';
import type { Mc6883 } from '@/cores/mc6883.ts';
import { SAM_CLOCK_HZ } from '@/machines/shared/sam/constants.ts';
import { DragonMemory } from './memory.ts';

export class Dragon64Memory extends DragonMemory {
  readonly acia = new Mc6551(SAM_CLOCK_HZ);

  constructor(sam: Mc6883, private readonly pia1: M6820) { super(sam, true); }

  override get romOffset(): number {
    return ((this.pia1.orb | ~this.pia1.ddrb) & 4) ? 0 : 0x4000;
  }

  override readByte(addr: number): number {
    addr &= 0xFFFF;
    if (addr < 0xFF00) {
      if (this.sam.ty) return this.ram[addr];
      if (addr < 0x8000) return this.ram[this.sam.p1 ? addr + 0x8000 : addr];
      if (addr < 0xC000) return this.rom[this.romOffset + addr - 0x8000];
      return this.cartRom[addr - 0xC000];
    }
    if (addr >= 0xFFE0) return this.rom[this.romOffset + (addr & 0x3FFF)];
    if (addr < 0xFF20 && (addr & 4)) return this.acia.read(addr & 3);
    return super.readByte(addr);
  }

  override writeByte(addr: number, value: number): void {
    addr &= 0xFFFF;
    if (addr < 0xFF00) {
      if (this.sam.ty) this.ram[addr] = value;
      else if (addr < 0x8000) this.ram[this.sam.p1 ? addr + 0x8000 : addr] = value;
      return;
    }
    if (addr < 0xFF20 && (addr & 4)) { this.acia.write(addr & 3, value); return; }
    super.writeByte(addr, value);
  }

  override peekByte(addr: number): number {
    if ((addr & 0xFFE4) === 0xFF04) return this.acia.peek(addr & 3);
    return super.peekByte(addr);
  }
}
