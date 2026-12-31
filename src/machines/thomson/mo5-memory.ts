/**
 * The MO5's address space.
 *
 *   0000-1FFF  video RAM: the pixel plane or the colour plane, chosen by the
 *              system PIA's PA0 (1 = pixels)
 *   2000-9FFF  32K RAM
 *   A000-A7BF  disk controller ROM, when it is fitted
 *   A7C0-A7FF  devices
 *   B000-EFFF  cartridge, over the BASIC ROM, when one is fitted
 *   C000-FFFF  BASIC and monitor ROM
 *
 * A cartridge changes bank when BFFC-BFFF is read, and also when B000-CFFF is
 * written; the low two address bits are the bank. MAME accepts both, and the
 * write has not been checked against a real cartridge.
 *
 * The register at A7CB (write only) puts something else at B000-EFFF. Bit 2 turns
 * it on and bits 0-1 are the bank: of a 64K cartridge if there is one, or else of
 * the RAM extension, where bit 3 lets writes through. Colocalc's own code shows the
 * first: bank 0 calls bank 1 by writing 0D there, and bank 1 writes 0C to come
 * back. MAME has the reset line leave the register as it is.
 *
 * What an address with nothing on it reads as is not defined (open question 5 in
 * docs/plans/thomson.md); it reads FF here.
 */

import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import { PLANE_SIZE, ThomsonMemory } from './memory.ts';

export const MO5_ROM_SIZE = 0x4000;
export const MO5_ROM_CRC = 0x237C60BF;

const ROM_BASE = 0xC000;
const IO_BASE = 0xA7C0;
const CARTRIDGE_BASE = 0xB000, CARTRIDGE_END = 0xF000;
/** The CPU's 2000-9FFF follows the two planes in `ram`. */
const FIXED_OFFSET = PLANE_SIZE;

/** The register at A7CB. */
const BANK = 0x03, WINDOW_ON = 0x04, RAM_WRITES = 0x08;
/** What BASIC leaves in RAM as it starts: A5 at 2200 before its memory test, and
 *  last of all, after that, the jump to C324 at 21FB. */
const BASIC_MARK = 0x2200, BASIC_STARTED = 0xA5, BASIC_JUMP = 0x21FB, JUMP_PAGE = 0xC3;

/** The cartridges that take their bank from it. */
const WINDOWED_BANKS = 4;

export function isMo5Rom(data: Uint8Array): boolean {
  return data.length === MO5_ROM_SIZE && crc32(data) === MO5_ROM_CRC;
}

export class Mo5Memory extends ThomsonMemory {
  readonly diskRomBase = 0xA000;
  /** What was last written to A7CB. */
  window = 0;

  constructor() { super(0xC000, MO5_ROM_SIZE); }

  override powerOn(): void {
    super.powerOn();
    this.window = 0;
  }

  /** The ROM takes BASIC for started once its mark is there. So a reset in the
   *  second its memory test lasts leaves it half set up, and every reset after
   *  that crashes too, until the machine is switched off. That is done here, as
   *  zx84's reset button is all there is to press. */
  override reset(): void {
    const { ram } = this;
    const high = ram[FIXED_OFFSET + BASIC_JUMP + 1], low = ram[FIXED_OFFSET + BASIC_JUMP + 2];
    const written = low !== 0 || (high !== 0 && high !== JUMP_PAGE);
    if (ram[FIXED_OFFSET + BASIC_MARK] === BASIC_STARTED && !written) this.powerOn();
    super.reset();
  }

  /** What A7CB puts at B000-EFFF, or null for what is normally there. */
  get windowShows(): 'cartridge' | 'ram' | null {
    if ((this.window & WINDOW_ON) === 0) return null;
    if (this.cartridge.bankCount === WINDOWED_BANKS) return 'cartridge';
    return this.extension.fitted ? 'ram' : null;
  }
  get windowBank(): number { return this.window & BANK; }
  get windowWritable(): boolean { return (this.window & RAM_WRITES) !== 0; }

  private read(addr: number): number {
    if (addr < PLANE_SIZE) return this.ram[this.videoOffset + addr];
    if (addr < 0xA000) return this.ram[FIXED_OFFSET + addr];
    if (addr < IO_BASE) return this.diskRom ? this.diskRom[addr - this.diskRomBase] : 0xFF;
    if (addr >= CARTRIDGE_BASE && addr < CARTRIDGE_END) {
      const at = addr - CARTRIDGE_BASE;
      const shows = this.windowShows;
      if (shows === 'ram') return this.extension.read(this.windowBank, at);
      if (shows === 'cartridge') return this.cartridge.read(at, this.windowBank);
      if (this.cartridge.fitted) return this.cartridge.read(at);
    }
    return addr >= ROM_BASE ? this.rom[addr - ROM_BASE] : 0xFF;
  }

  readByte(addr: number): number {
    addr &= 0xFFFF;
    if ((addr & 0xFFC0) === IO_BASE) return this.io.read(addr & 0x3F) & 0xFF;
    const value = this.read(addr);
    if ((addr & 0xFFFC) === 0xBFFC && this.windowShows === null) this.cartridge.select(addr);
    return value;
  }

  peekByte(addr: number): number {
    addr &= 0xFFFF;
    return (addr & 0xFFC0) === IO_BASE ? this.io.peek(addr & 0x3F) & 0xFF : this.read(addr);
  }

  writeByte(addr: number, value: number): void {
    addr &= 0xFFFF;
    if (addr < PLANE_SIZE) {
      this.beforeVideoWrite();
      this.ram[this.videoOffset + addr] = value;
    } else if (addr < 0xA000) {
      this.ram[FIXED_OFFSET + addr] = value;
    } else if ((addr & 0xFFC0) === IO_BASE) {
      this.io.write(addr & 0x3F, value & 0xFF);
    } else if (addr >= CARTRIDGE_BASE && addr < CARTRIDGE_END) {
      const shows = this.windowShows;
      if (shows === 'ram') {
        if (this.windowWritable) this.extension.write(this.windowBank, addr - CARTRIDGE_BASE, value);
      } else if (shows === null && addr < 0xD000) this.cartridge.select(addr);
    }
  }

  override saveState(w: StateWriter): void {
    super.saveState(w);
    w.u8(this.window);
  }

  override loadState(r: StateReader): void {
    super.loadState(r);
    this.window = r.u8();
  }
}
