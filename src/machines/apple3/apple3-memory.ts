/**
 * Apple III memory.
 *
 * RAM is a 32K system bank and a number of 32K user banks. The CPU's 64K is
 * the system bank at $0000-$1FFF and $A000-$FFFF with one user bank between,
 * at $2000-$9FFF, picked by the E-VIA's port A. On top of that:
 *
 *  - Any address in $0000-$00FF goes to the page the zero-page register
 *    ($FFD0) names, and the stack page to page 1 or to that page with bit 0
 *    flipped (the alternate stack), as the environment register says.
 *  - $C000-$C0FF is I/O, and $C100-$C4FF and $C800-$CFFF the slots' ROM, while
 *    I/O is on; $C500-$C7FF is always RAM.
 *  - $F000-$FFFF reads the boot ROM while it is on; writes go to the RAM below.
 *  - $FFD0-$FFEF is the two VIAs, over ROM and RAM alike; $FFC0-$FFCF is
 *    always RAM.
 *  - $C000-$FFFF can be write protected.
 *  - A user bank that is not fitted reads $FF and keeps nothing. SOS counts
 *    the banks by writing a zero to each and looking for it.
 *
 * An enhanced indirect access (see apple3-cpu.ts) uses none of that map: X
 * byte $8n puts user bank n at $0000-$7FFF and bank n+1 at $8000-$FFFF, and
 * $8F gives the system bank and user bank 0 with no I/O, ROM or VIAs over
 * them. An address in $0000-$00FF is still the zero page.
 */

import type { IMachineMemory } from '@/machines/machine.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import {
  APPLE3_ROM_SIZE, ENV_IO, ENV_NORMAL_STACK, ENV_PROTECT, ENV_ROM,
} from './constants.ts';

const BANK = 0x8000;
/** A page whose accesses are decoded one by one. */
const SPECIAL = -1;
/** A page that ignores writes. */
const PROTECTED = -2;
/** A page of a user bank that is not fitted. */
const MISSING = -3;

/** The memory-mapped hardware. */
export interface Apple3Io {
  /** $C000-$C0FF. */
  read(addr: number): number;
  write(addr: number, value: number): void;
  peek(addr: number): number;
  /** $FFD0-$FFEF. */
  readVia(addr: number): number;
  writeVia(addr: number, value: number): void;
  peekVia(addr: number): number;
}

export class Apple3Memory implements IMachineMemory {
  /** The user banks in order, then the system bank. */
  ram: Uint8Array;
  readonly rom = new Uint8Array(APPLE3_ROM_SIZE).fill(0xFF);
  io!: Apple3Io;
  /** User banks fitted. */
  banks = 0;
  /** Where the system bank starts in `ram`. */
  system = 0;

  /** The registers the map is made from, as their VIA pins stand. */
  env = 0xFF;
  zeroPage = 0xFF;
  bank = 0x0F;
  /** The VIAs answer at $FFD0-$FFEF: not in Apple II mode. */
  native = true;

  /** Where each page of the CPU's 64K is in `ram`, or one of the marks above. */
  private readonly readMap = new Int32Array(256);
  private readonly writeMap = new Int32Array(256);
  private zpBase = 0;

  constructor(kilobytes = 256) {
    this.ram = new Uint8Array(0);
    this.fit(kilobytes);
  }

  /** Fit an amount of RAM, which empties it. */
  fit(kilobytes: number): void {
    this.ram = new Uint8Array(kilobytes * 1024);
    this.banks = this.ram.length / BANK - 1;
    this.system = this.banks * BANK;
    this.rebuild();
  }

  loadRom(data: Uint8Array): void {
    this.rom.fill(0xFF);
    // A longer image has the boot ROM at its end.
    const image = data.subarray(Math.max(0, data.length - APPLE3_ROM_SIZE));
    this.rom.set(image, APPLE3_ROM_SIZE - image.length);
  }

  /** Offset in `ram` of a user bank, or MISSING. There are four bank lines
   *  however much is fitted. */
  private bankBase(n: number): number {
    n &= 0x0F;
    return n < this.banks ? n * BANK : MISSING;
  }

  /** Offset in `ram` of page `page` of the system bank, or for $20-$9F of user
   *  bank `userBase`. */
  private pageBase(page: number, userBase: number): number {
    if (page < 0x20) return this.system + (page << 8);
    if (page < 0xA0) return userBase < 0 ? MISSING : userBase + ((page - 0x20) << 8);
    return this.system + ((page - 0x80) << 8);
  }

  /** Work the map out again after one of the registers changed. */
  rebuild(): void {
    const { env, readMap, writeMap } = this;
    const user = this.bankBase(this.bank);
    for (let page = 0; page < 256; page++) readMap[page] = writeMap[page] = this.pageBase(page, user);
    this.zpBase = readMap[0] = writeMap[0] = this.pageBase(this.zeroPage, user);
    if (!(env & ENV_NORMAL_STACK)) readMap[1] = writeMap[1] = this.pageBase(this.zeroPage ^ 1, user);
    if (env & ENV_PROTECT) for (let page = 0xC0; page < 0x100; page++) writeMap[page] = PROTECTED;
    if (env & ENV_IO) {
      readMap[0xC0] = writeMap[0xC0] = SPECIAL;
      for (let page = 0xC1; page <= 0xCF; page++) {
        if (page < 0xC5 || page >= 0xC8) { readMap[page] = SPECIAL; writeMap[page] = PROTECTED; }
      }
    }
    if (env & ENV_ROM) for (let page = 0xF0; page < 0x100; page++) readMap[page] = SPECIAL;
    readMap[0xFF] = writeMap[0xFF] = SPECIAL;
  }

  readByte(addr: number): number {
    const at = this.readMap[addr >> 8];
    if (at >= 0) return this.ram[at | (addr & 0xFF)];
    if (at === MISSING) return 0xFF;
    if (addr < 0xF000) return addr < 0xC100 ? this.io.read(addr) : this.slotRom(addr, true);
    if (addr >= 0xFFC0 && addr < 0xFFF0) {
      if (addr < 0xFFD0) return this.ram[this.system + 0x7F00 + (addr & 0xFF)];
      if (this.native) return this.io.readVia(addr);
    }
    return this.env & ENV_ROM ? this.rom[addr & 0xFFF] : this.ram[this.system + 0x7F00 + (addr & 0xFF)];
  }

  peekByte(addr: number): number {
    addr &= 0xFFFF;
    const at = this.readMap[addr >> 8];
    if (at >= 0) return this.ram[at | (addr & 0xFF)];
    if (addr >= 0xC000 && addr < 0xC100) return this.io.peek(addr);
    if (addr < 0xF000) return this.slotRom(addr, false);
    if (addr >= 0xFFD0 && addr < 0xFFF0 && this.native) return this.io.peekVia(addr);
    return this.readByte(addr);
  }

  writeByte(addr: number, val: number): void {
    const at = this.writeMap[addr >> 8];
    if (at >= 0) { this.ram[at | (addr & 0xFF)] = val; return; }
    if (at === PROTECTED || at === MISSING) return;
    if (addr < 0xF000) { this.io.write(addr, val & 0xFF); return; }
    if (addr >= 0xFFD0 && addr < 0xFFF0 && this.native) { this.io.writeVia(addr, val & 0xFF); return; }
    // $FFC0-$FFCF is the only part of the top page protection leaves alone.
    if ((this.env & ENV_PROTECT) && (addr < 0xFFC0 || addr >= 0xFFD0)) return;
    this.ram[this.system + 0x7F00 + (addr & 0xFF)] = val;
  }

  /** No card is ever fitted, so the slots' ROM space is an open bus. */
  private slotRom(_addr: number, _access: boolean): number { return 0xFF; }

  // ── Enhanced indirect addressing ─────────────────────────────────────────

  /** The pointers in zero pages $18-$1F have X bytes. */
  get extended(): boolean { return (this.zeroPage & 0xF8) === 0x18; }

  /** The X byte beside the pointer byte at zero-page address `addr`: the one
   *  whose address differs in A10 and A11. */
  xByteAt(addr: number): number {
    return this.ram[this.system + (((this.zeroPage << 8) | (addr & 0xFF)) ^ 0x0C00)];
  }

  /** Where an enhanced indirect access goes in `ram`; negative for a bank that
   *  is not there. */
  private extendedOffset(addr: number, xByte: number): number {
    if (addr < 0x100) return this.zpBase | addr;
    const n = xByte & 0x0F;
    if (n === 0x0F) return this.pageBase(addr >> 8, 0) | (addr & 0xFF);
    const base = this.bankBase(n + (addr >> 15));
    return base < 0 ? base : base | (addr & 0x7FFF);
  }

  readExtended(addr: number, xByte: number): number {
    const at = this.extendedOffset(addr, xByte);
    return at < 0 ? 0xFF : this.ram[at];
  }

  writeExtended(addr: number, xByte: number, val: number): void {
    const at = this.extendedOffset(addr, xByte);
    if (at >= 0) this.ram[at] = val;
  }

  // ── Debugger's view ──────────────────────────────────────────────────────

  readBlock(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.peekByte(addr + i);
    return out;
  }

  snapshot(): Uint8Array { return this.readBlock(0, 0x10000); }

  /** RAM in 16K pieces: two to a user bank, and the system bank last. */
  get ramBankCount(): number { return this.ram.length >> 14; }
  getRamBank(n: number): Uint8Array {
    const at = (n % this.ramBankCount) << 14;
    return this.ram.subarray(at, at + 0x4000);
  }

  reset(): void {
    this.env = this.zeroPage = 0xFF;
    this.bank = 0x0F;
    this.native = true;
    this.rebuild();
  }

  /** The registers are the VIAs', which restore them. */
  saveState(w: StateWriter): void { w.bytes(this.ram); }
  loadState(r: StateReader): void {
    const ram = r.bytes(0x100000);
    if (ram.length !== this.ram.length) throw new Error('Snapshot is corrupt (memory size)');
    this.ram.set(ram);
  }
}
