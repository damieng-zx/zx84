/**
 * Commodore PET memory: the CPU's 64K map.
 *
 *   $0000-$7FFF  RAM, 4K to 32K of it
 *   $8000-$8FFF  the screen: 1K on a 40-column board, 2K on an 80, repeated
 *   $9000-$AFFF  sockets for other people's ROMs, empty here ($BFFF too on a
 *                machine whose BASIC starts at $C000)
 *   $B000-$DFFF  BASIC (BASIC 1 and 2 are the 8K from $C000)
 *   $E000-$E7FF  the editor
 *   $E800-$E8FF  I/O
 *   $F000-$FFFF  the KERNAL
 *
 * Nothing answers a read of an empty place, and the CPU gets back what was last
 * on the bus: the top half of the address, for nearly every instruction.
 *
 * The 8096's board puts 64K more under all of $8000-$FFFF, as four blocks of
 * 16K. The register at $FFF0, which can only be written, says what shows:
 *
 *   bit 7  the board's RAM is in        bit 3  block 2 or 3 at $C000
 *   bit 6  I/O shows through it         bit 2  block 0 or 1 at $8000
 *   bit 5  the screen shows through it  bits 1, 0  $C000, $8000 write protected
 */

import type { IMachineMemory } from '@/machines/machine.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { PetRom } from './models.ts';

type IoRead = (addr: number) => number;
type IoWrite = (addr: number, value: number) => void;

/** The first address of ROM (or of a ROM socket). */
const ROM_BASE = 0x9000;
const BOARD_CONTROL = 0xFFF0;

export class PetMemory implements IMachineMemory {
  /** The RAM on the CPU's bus at $0000. */
  readonly ram = new Uint8Array(0x8000);
  ramSize = 0x8000;
  readonly screen: Uint8Array;
  readonly chargen = new Uint8Array(0x800);
  /** $9000-$FFFF as the ROMs fill it, and which 2K pieces have a ROM. */
  private readonly rom = new Uint8Array(0x10000 - ROM_BASE);
  private readonly romFitted = new Uint8Array(0x20);

  /** The 8096's board, or null, and its register. */
  board: Uint8Array | null = null;
  boardControl = 0;

  ioRead: IoRead = () => 0xFF;
  ioWrite: IoWrite = () => {};
  /** I/O as the debugger sees it: no side effects. */
  ioPeek: IoRead = () => 0xFF;
  /** The screen is about to change: the video draws up to now first. */
  beforeScreenWrite: () => void = () => {};

  constructor(columns: 40 | 80) {
    this.screen = new Uint8Array(columns === 80 ? 0x800 : 0x400);
    this.reset();
  }

  /** Power on: RAM as it settles. */
  reset(): void {
    for (let i = 0; i < this.ram.length; i++) this.ram[i] = (i & 0x40) === 0 ? 0x00 : 0xFF;
    for (let i = 0; i < this.screen.length; i++) this.screen[i] = (i * 73 + (i >> 5)) & 0xFF;
    this.board?.fill(0);
    this.boardControl = 0;
  }

  fit(ramSize: number, board64k: boolean): void {
    this.ramSize = ramSize;
    if (board64k !== (this.board !== null)) this.board = board64k ? new Uint8Array(0x10000) : null;
    this.boardControl = 0;
  }

  /** Put the ROMs in their sockets, from an image of them end to end. A short
   *  image leaves the rest as they are. */
  loadRoms(layout: readonly PetRom[], image: Uint8Array): void {
    let at = 0;
    for (const { size, base } of layout) {
      const chip = image.subarray(at, at + size);
      at += size;
      if (chip.length < size) return;
      if (base === null) { this.chargen.set(chip); continue; }
      this.rom.set(chip, base - ROM_BASE);
      for (let a = base; a < base + size; a += 0x800) this.romFitted[a >> 11] = 1;
    }
  }

  /**
   * Make the character ROM the first PET's. The one ROM kept on the ROM host is
   * the later -10; the -08 before it differs only in its second half, where the
   * capitals and the small letters change places. An -08 put in the socket by
   * hand is known by the capital A where the -10 has a small one.
   */
  swapCase(): void {
    const rom = this.chargen;
    const half = 0x400, letters = 26 * 8, small = half + 8, capitals = half + 65 * 8;
    if (rom.subarray(small, small + 8).every((b, i) => b === rom[8 + i])) return;
    const was = rom.slice(small, small + letters);
    rom.copyWithin(small, capitals, capitals + letters);
    rom.set(was, capitals);
  }

  /** A view of one ROM, for the debugger. */
  romAt(base: number, size: number): Uint8Array { return this.rom.subarray(base - ROM_BASE, base - ROM_BASE + size); }

  /** The board's RAM is what the CPU sees at `addr` ($8000 up). */
  private onBoard(addr: number): boolean {
    const c = this.boardControl;
    if (this.board === null || (c & 0x80) === 0) return false;
    if ((c & 0x20) !== 0 && addr < 0x9000) return false;
    return !((c & 0x40) !== 0 && addr >= 0xE800 && addr < 0xF000);
  }

  private boardIndex(addr: number): number {
    const block = addr < 0xC000 ? (this.boardControl >> 2) & 1 : 2 | ((this.boardControl >> 3) & 1);
    return (block << 14) | (addr & 0x3FFF);
  }

  // ── CPU bus ──────────────────────────────────────────────────────────────

  readByte(addr: number): number {
    addr &= 0xFFFF;
    if (addr < 0x8000) return addr < this.ramSize ? this.ram[addr] : addr >> 8;
    if (this.boardControl !== 0 && this.onBoard(addr)) return this.board![this.boardIndex(addr)];
    if (addr < ROM_BASE) return this.screen[addr & (this.screen.length - 1)];
    if (addr >= 0xE800 && addr < 0xF000) return addr < 0xE900 ? this.ioRead(addr) : addr >> 8;
    return this.romFitted[addr >> 11] === 1 ? this.rom[addr - ROM_BASE] : addr >> 8;
  }

  writeByte(addr: number, value: number): void {
    addr &= 0xFFFF;
    value &= 0xFF;
    if (addr < 0x8000) {
      if (addr < this.ramSize) this.ram[addr] = value;
      return;
    }
    if (this.board !== null && addr === BOARD_CONTROL) { this.boardControl = value; return; }
    if (this.boardControl !== 0 && this.onBoard(addr)) {
      const wp = addr < 0xC000 ? 0x01 : 0x02;
      if ((this.boardControl & wp) === 0) this.board![this.boardIndex(addr)] = value;
      return;
    }
    if (addr < ROM_BASE) {
      this.beforeScreenWrite();
      this.screen[addr & (this.screen.length - 1)] = value;
    } else if (addr >= 0xE800 && addr < 0xE900) {
      this.ioWrite(addr, value);
    }
  }

  /** What the CPU would read, without the side effects of I/O. */
  peekByte(addr: number): number {
    addr &= 0xFFFF;
    if (addr >= 0xE800 && addr < 0xE900 && !(this.boardControl !== 0 && this.onBoard(addr))) return this.ioPeek(addr) & 0xFF;
    return this.readByte(addr);
  }

  readBlock(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.peekByte((addr + i) & 0xFFFF);
    return out;
  }

  snapshot(): Uint8Array { return this.readBlock(0, 0x10000); }

  /** The 32K on the CPU's bus as two banks, then the 8096's four. */
  get ramBankCount(): number { return this.board ? 6 : 2; }

  getRamBank(n: number): Uint8Array {
    const count = this.ramBankCount;
    const bank = ((n % count) + count) % count;
    return bank < 2 ? this.ram.subarray(bank << 14, (bank + 1) << 14)
      : this.board!.subarray((bank - 2) << 14, (bank - 1) << 14);
  }

  // ── Snapshots ────────────────────────────────────────────────────────────

  saveState(w: StateWriter): void {
    w.raw(this.ram);
    w.raw(this.screen);
    w.u8(this.boardControl);
    if (this.board) w.raw(this.board);
  }

  loadState(r: StateReader): void {
    r.rawInto(this.ram);
    r.rawInto(this.screen);
    this.boardControl = r.u8();
    if (this.board) r.rawInto(this.board);
  }
}
