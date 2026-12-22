/**
 * Tandy Color Computer 3 address map, as the GIME decodes it.
 *
 *   $0000-$FDFF  eight 8K slots, each the RAM block (or ROM) its MMU register
 *                names; with the MMU off slot n is block $38 + n
 *   $FE00-$FEFF  slot 7, or with INIT0's MC3 the constant page ($7FE00)
 *   $FF00-$FF1F  PIA 0           $FF20-$FF3F  PIA 1
 *   $FF40-$FF5F  cartridge I/O (SCS): the disk controller when it is fitted
 *   $FF60-$FF8F  unused ($FF)
 *   $FF90-$FFBF  GIME registers, MMU and palette (gime.ts)
 *   $FFC0-$FFDF  SAM control bits (write only)
 *   $FFE0-$FFFF  the vectors, from the internal ROM in every map
 *
 * Physical RAM is 128K (blocks $30-$3F; a lower block number reaches the same
 * RAM through its low four bits) or 512K (blocks $00-$3F). It is held here at
 * its 512K address in every case, so physical $70000 is the RAM BASIC boots in.
 *
 * ROM mode (the SAM's TY clear, `$FFDE`): a slot mapped to block $3C-$3F shows
 * ROM instead, the 8K of the $8000-$FFFF ROM space the block's low two bits
 * pick ($3C the first, $3F the last), whichever slot it is in: Castle of
 * Tharoggad maps $3E and $3F at $8000 and jumps there into its own code. INIT0's MC1-MC0 say whose: 0x the internal
 * ROM for the low 16K and the cartridge for the high, 10 the internal 32K,
 * 11 the cartridge's 32K. A pak sees the CPU's address lines, and a 32K
 * CoCo 3 pak starts at its offset 0 from $C000 (Super Pitfall's first bytes
 * are `JMP $CC5F`) and keeps running there when it switches to the 32K map,
 * so it is modelled with A14 inverted: $C000-$FFFF is its first 16K and
 * $8000-$BFFF its second, in both maps. UNVERIFIED against a pak's schematic.
 * All-RAM mode (`$FFDF`) shows RAM everywhere. Writes
 * to ROM go nowhere.
 *
 * The vectors: the CoCo 3 ROM copies BASIC from ROM to RAM and enters all-RAM
 * mode without ever writing $FFE0-$FFFF, and its interrupts keep working, so
 * the GIME reads the vectors from the internal ROM whatever the map. That is
 * an inference from the ROM; the references only say the vectors cannot be
 * changed.
 *
 * The decode is the board's hottest path: the slots are resolved into two
 * small tables when the map changes, and `readByte` is a few compares.
 */

import type { Mc6883 } from '@/cores/mc6883.ts';
import { CocoMemory } from './memory.ts';
import { Gime } from './gime.ts';

const SLOT_RAM = 0;
const SLOT_ROM = 1;
const SLOT_CART = 2;

/** The internal ROM: $8000-$FFFF. */
export const COCO3_ROM_SIZE = 0x8000;
/** The cartridge window the GIME can show: 32K. */
export const COCO3_CART_WINDOW = 0x8000;
/** The physical RAM's top: the constant page and the boot RAM live there. */
export const COCO3_RAM_SPACE = 0x80000;
const CONSTANT_PAGE = 0x7FE00;

export type Coco3Ram = 128 | 512;

export class Coco3Memory extends CocoMemory {
  override readonly ram = new Uint8Array(COCO3_RAM_SPACE);
  override readonly cartRom = new Uint8Array(COCO3_CART_WINDOW).fill(0xFF);
  readonly rom = new Uint8Array(COCO3_ROM_SIZE).fill(0xFF);
  readonly gime = new Gime();
  /** Kilobytes of physical RAM. */
  ramSize: Coco3Ram = 128;

  /** Per slot: what it shows (SLOT_*) and the offset of its first byte in
   *  that array. */
  private readonly slotKind = new Uint8Array(8);
  private readonly slotOff = new Int32Array(8);

  constructor(private readonly sam3: Mc6883) {
    super(sam3);
    this.gime.onMapChange = () => this.remap();
    this.remap();
  }

  /** The physical address of a 6-bit block's first byte. */
  blockAddress(block: number): number {
    const b = this.ramSize === 128 ? (block & 0x0F) | 0x30 : block & 0x3F;
    return b << 13;
  }

  /** Mask and fill that fold a physical address onto the fitted RAM. */
  get physMask(): number { return this.ramSize === 128 ? 0x1FFFF : 0x7FFFF; }
  get physFill(): number { return this.ramSize === 128 ? 0x60000 : 0; }

  /** Resolve the eight slots after a change to the MMU, INIT0, INIT1 or the
   *  SAM's map type. */
  remap(): void {
    const gime = this.gime;
    const romMode = !this.sam3.ty;
    const map = gime.romMap;
    for (let s = 0; s < 8; s++) {
      const block = gime.blockFor(s) & 0x3F;
      if (romMode && block >= 0x3C) {
        const k = block & 3;
        const internal = map === 2 || (map < 2 && k < 2);
        this.slotKind[s] = internal ? SLOT_ROM : SLOT_CART;
        // The internal ROM in CPU order; a pak with A14 inverted (see the
        // file comment).
        this.slotOff[s] = (internal ? k : k ^ 2) << 13;
      } else {
        this.slotKind[s] = SLOT_RAM;
        this.slotOff[s] = this.blockAddress(block);
      }
    }
  }

  private slotRead(addr: number): number {
    const s = addr >> 13;
    const off = this.slotOff[s] | (addr & 0x1FFF);
    const kind = this.slotKind[s];
    if (kind === SLOT_RAM) return this.ram[off];
    return kind === SLOT_ROM ? this.rom[off] : this.cartRom[off];
  }

  override readByte(addr: number): number {
    addr &= 0xFFFF;
    if (addr < 0xFE00) {
      const s = addr >> 13;
      if (this.slotKind[s] === SLOT_RAM) return this.ram[this.slotOff[s] | (addr & 0x1FFF)];
      return this.slotRead(addr);
    }
    if (addr < 0xFF00) {
      if (this.gime.constantPage) return this.ram[CONSTANT_PAGE | (addr & 0xFF)];
      return this.slotRead(addr);
    }
    if (addr < 0xFF20) return this.pia0Read(addr & 3) & 0xFF;
    if (addr < 0xFF40) return this.pia1Read(addr & 3) & 0xFF;
    if (addr < 0xFF60) return this.scsRead(addr) & 0xFF;
    if (addr < 0xFF90) return 0xFF;
    if (addr < 0xFFC0) return this.gime.read(addr);
    if (addr >= 0xFFE0) return this.rom[addr - 0x8000];
    return 0xFF;
  }

  override peekByte(addr: number): number {
    addr &= 0xFFFF;
    if (addr >= 0xFF90 && addr < 0xFFC0) return this.gime.peek(addr);
    return super.peekByte(addr);
  }

  override writeByte(addr: number, val: number): void {
    addr &= 0xFFFF;
    val &= 0xFF;
    if (addr < 0xFE00) {
      const s = addr >> 13;
      if (this.slotKind[s] === SLOT_RAM) this.ram[this.slotOff[s] | (addr & 0x1FFF)] = val;
      return;
    }
    if (addr < 0xFF00) {
      if (this.gime.constantPage) { this.ram[CONSTANT_PAGE | (addr & 0xFF)] = val; return; }
      const s = 7;
      if (this.slotKind[s] === SLOT_RAM) this.ram[this.slotOff[s] | (addr & 0x1FFF)] = val;
      return;
    }
    if (addr < 0xFF20) { this.pia0Write(addr & 3, val); return; }
    if (addr < 0xFF40) { this.pia1Write(addr & 3, val); return; }
    if (addr < 0xFF60) { this.scsWrite(addr, val); return; }
    if (addr < 0xFF90) return;
    if (addr < 0xFFC0) { this.gime.write(addr, val); return; }
    if (addr < 0xFFE0) { this.sam3.write(addr); this.remap(); }
  }

  /** The 64K the CPU sees as RAM through the MMU now, ROM mode or not (the
   *  BASIC listing reads its program from here). */
  mappedRam(): Uint8Array {
    const out = new Uint8Array(0x10000);
    for (let s = 0; s < 8; s++) {
      const at = this.blockAddress(this.gime.blockFor(s));
      out.set(this.ram.subarray(at, at + 0x2000), s << 13);
    }
    if (this.gime.constantPage) out.set(this.ram.subarray(CONSTANT_PAGE, CONSTANT_PAGE + 0x100), 0xFE00);
    return out;
  }

  override get ramBankCount(): number { return (this.ramSize * 1024) / 0x4000; }

  override getRamBank(n: number): Uint8Array {
    const count = this.ramBankCount;
    const bank = ((n % count) + count) % count;
    const base = this.physFill + bank * 0x4000;
    return this.ram.subarray(base, base + 0x4000);
  }

  /** A Program Pak of up to 32K. A power-of-two image repeats through the
   *  window; any other size reads $FF past its end. */
  override insertCartridge(data: Uint8Array): boolean {
    if (data.length === 0 || data.length > COCO3_CART_WINDOW) return false;
    const pow2 = (data.length & (data.length - 1)) === 0;
    for (let i = 0; i < COCO3_CART_WINDOW; i++) {
      this.cartRom[i] = pow2 ? data[i & (data.length - 1)] : i < data.length ? data[i] : 0xFF;
    }
    return true;
  }

  override ejectCartridge(): void { this.cartRom.fill(0xFF); }

  /** The 32K CoCo 3 ROM. Its first 16K is Extended and Color BASIC as the
   *  CoCo 2 has them (the fast tape loader finds BLKIN there). */
  override loadRom(data: Uint8Array): boolean {
    if (data.length !== COCO3_ROM_SIZE) return false;
    this.rom.set(data);
    this.extBasicRom.set(data.subarray(0, 0x2000));
    this.basicRom.set(data.subarray(0x2000, 0x4000));
    return true;
  }
}
