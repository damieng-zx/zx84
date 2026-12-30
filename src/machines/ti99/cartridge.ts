/**
 * The TI-99/4A's cartridge port, as the CPU sees it: >6000 to >7FFF. A
 * cartridge's GROMs answer with the console's own, in `grom.ts`.
 *
 * The CPU makes every write by reading the word first, and the boards decode
 * writes alone, so a bank changes only once the instruction's read is done.
 *
 * How the boards switch is taken from the cartridges' own programs, as no
 * document of TI's or the makers' was found:
 *
 *   paged    Every two-bank cartridge goes from one bank to the other by writing
 *            to an address with bit 1 set or clear, anywhere from >6000 to >7FFE.
 *            Larger boards carry on up the address lines from there.
 *   mbx      I'm Hiding and Sewermania write a bank number from 0 to 3 to >6FFE
 *            and jump into >7000-7FFF. Bank 0 is always at >6000, except for
 *            1K of RAM from >6C00.
 *
 * UNVERIFIED: which bank a board starts in. Here it is the one a write to >6000
 * picks.
 */

import { type TiBoard, type TiCartridge, TI_BOARDS, TI_MAX_GROM, TI_MAX_ROM } from '@/media/cartridge/ti-cartridge.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { StateSink, StateSource } from '@/utils/state-stream.ts';

const WINDOW = 0x2000;
const HALF = 0x1000;
const OFFSET = WINDOW - 1;

/** Mini Memory's RAM, and MBX's with the register in its last word. */
const MINI_RAM = 0x1000;
const MBX_RAM = 0x0C00;
const MBX_BANK = 0x0FFE;
const RAM_SIZE: Readonly<Record<TiBoard, number>> = { standard: 0, paged: 0, inverted: 0, minimem: 0x1000, mbx: 0x400 };

const EMPTY = new Uint8Array(WINDOW);

/** The ROM filled out to a power of two of whole banks, so that a bank number
 *  can be cut to size with a mask. */
function wholeBanks(rom: Uint8Array, inverted: boolean): Uint8Array {
  let size = WINDOW;
  while (size < rom.length) size *= 2;
  if (size === rom.length) return rom;
  const out = new Uint8Array(size);
  // The last bank of an inverted file is the first one picked.
  out.set(rom, inverted ? size - rom.length : 0);
  return out;
}

export class Ti99Cartridge {
  /** What the cartridge is called; '' for an empty port, and for the console's
   *  default cartridge, as the port is still the user's to fill. */
  name = '';
  fitted = false;
  board: TiBoard = 'standard';
  rom: Uint8Array = EMPTY;
  grom: Uint8Array = new Uint8Array(0);
  /** The board's RAM, or none. */
  ram = new Uint8Array(0);
  /** The bank picked: of 8K, or 4K on an MBX board. */
  bank = 0;

  /** Where in `rom` each half of the window looks. */
  private low = 0;
  private high = HALF;
  /** Where in the window the RAM is; past the end for none. */
  private ramStart = WINDOW;
  private ramEnd = WINDOW;

  get banks(): number { return this.rom.length / (this.board === 'mbx' ? HALF : WINDOW); }

  insert(cartridge: TiCartridge, name: string): void {
    this.name = name;
    this.fitted = true;
    this.board = cartridge.board;
    this.rom = wholeBanks(cartridge.rom, cartridge.board === 'inverted');
    this.grom = cartridge.grom;
    this.ram = new Uint8Array(RAM_SIZE[this.board]);
    if (cartridge.ram) this.ram.set(cartridge.ram.subarray(0, this.ram.length));
    this.ramStart = this.board === 'minimem' ? MINI_RAM : this.board === 'mbx' ? MBX_RAM : WINDOW;
    this.ramEnd = this.ramStart + this.ram.length;
    this.select(0);
  }

  eject(): void {
    this.insert({ board: 'standard', rom: EMPTY, grom: new Uint8Array(0), ram: null, note: '' }, '');
    this.fitted = false;
  }

  /** Power on. Mini Memory's RAM has a battery, and keeps. */
  reset(): void {
    if (this.board === 'mbx') this.ram.fill(0);
    this.select(0);
  }

  private select(bank: number): void {
    this.bank = bank & (this.banks - 1);
    if (this.board === 'mbx') {
      this.low = 0;
      this.high = this.bank * HALF;
    } else {
      this.low = (this.board === 'inverted' ? this.banks - 1 - this.bank : this.bank) * WINDOW;
      this.high = this.low + HALF;
    }
  }

  /** The bank of `rom` in view at >6000, by its place in the file. */
  get fileBank(): number { return this.low / WINDOW; }

  readWord(addr: number): number {
    const a = addr & OFFSET & ~1;
    if (a >= this.ramStart && a < this.ramEnd) {
      const r = a - this.ramStart;
      return (this.ram[r] << 8) | this.ram[r + 1];
    }
    const at = a < HALF ? this.low + a : this.high + a - HALF;
    return (this.rom[at] << 8) | this.rom[at + 1];
  }

  writeWord(addr: number, value: number): void {
    const a = addr & OFFSET & ~1;
    if (a >= this.ramStart && a < this.ramEnd) {
      this.ram[a - this.ramStart] = value >> 8;
      this.ram[a - this.ramStart + 1] = value;
    }
    if (this.board === 'mbx') {
      if (a === MBX_BANK) this.select(value >> 8);
    } else {
      this.select(a >> 1);
    }
  }

  /** For the debugger: no bank changes. */
  peekByte(addr: number): number {
    const w = this.readWord(addr);
    return addr & 1 ? w & 0xFF : w >> 8;
  }

  /** Writes RAM only. */
  pokeByte(addr: number, value: number): void {
    const a = addr & OFFSET;
    if (a >= this.ramStart && a < this.ramEnd) this.ram[a - this.ramStart] = value;
  }

  // ── State ──────────────────────────────────────────────────────────────

  saveState(w: StateSink): void {
    w.bool(this.fitted);
    if (!this.fitted) return;
    w.str(this.name);
    w.str(this.board);
    w.bytes(this.rom);
    w.bytes(this.grom);
    w.bytes(this.ram);
    w.u16(this.bank);
  }

  loadState(r: StateSource): void {
    if (!r.bool()) { this.eject(); return; }
    const name = r.str();
    const board = r.str() as TiBoard;
    if (!TI_BOARDS.includes(board)) throw new Error(`This snapshot has a cartridge board zx84 does not (${board})`);
    const rom = r.bytes(TI_MAX_ROM), grom = r.bytes(TI_MAX_GROM), ram = r.bytes(HALF), bank = r.u16();
    this.insert({ board, rom, grom, ram, note: '' }, name);
    this.select(bank);
  }
}

// ── A cartridge as one file ────────────────────────────────────────────────

const MAGIC = 'ZXTC';

/** One file of a cartridge that may have come in several, for the shell to
 *  keep and put back. */
export function packTiCartridge(c: TiCartridge): Uint8Array {
  const w = new StateWriter();
  w.section(MAGIC, () => {
    w.str(c.board);
    w.bytes(c.rom);
    w.bytes(c.grom);
    w.bytes(c.ram ?? new Uint8Array(0));
  });
  return w.finish();
}

/** The cartridge in such a file, or null for any other. */
export function unpackTiCartridge(data: Uint8Array): TiCartridge | null {
  const r = new StateReader(data);
  if (!r.peekSection(MAGIC)) return null;
  const s = r.section(MAGIC);
  const board = s.str() as TiBoard;
  if (!TI_BOARDS.includes(board)) return null;
  const rom = s.bytes(TI_MAX_ROM), grom = s.bytes(TI_MAX_GROM), ram = s.bytes(HALF);
  return { board, rom, grom, ram: ram.length > 0 ? ram : null, note: '' };
}
