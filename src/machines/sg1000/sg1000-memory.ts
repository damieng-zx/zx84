/**
 * Sg1000Memory: the 64K address space of an SG-1000 or SC-3000.
 *
 *   0000-BFFF   the cartridge
 *   C000-FFFF   the machine's own RAM, 1K or 2K, repeated through the range
 *
 * Some cartridges add RAM of their own (see cartridge.ts), over their ROM or in
 * place of the machine's. An image smaller than the range repeats in it, since
 * nothing decodes the address lines it does not have. An address nothing answers
 * reads as the high byte of the address on the SC-3000 (MacDonald), and is taken
 * as FF on the SG-1000, which nobody has measured.
 *
 * Terebi Oekaki's cartridge has a drawing tablet at 6000-BFFF (see tablet.ts).
 *
 * The SF-7000 goes in the slot instead of a cartridge, and its 64K of RAM is then
 * the whole space, with its ROM over the start of it for reads (see sf7000.ts).
 *
 * The space is a table of 1K pages, rebuilt when a cartridge goes in or out or the
 * SF-7000's ROM does, so an access is one lookup.
 */

import type { IMachineMemory } from '@/machines/machine.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { SG_CART_MAX, detectSgBoard, hasTablet, isSgBoard, sgBoard, type SgBoard } from './cartridge.ts';
import type { Sf7000 } from './sf7000.ts';
import { DrawingTablet } from './tablet.ts';

const PAGE = 0x400;
const PAGE_MASK = PAGE - 1;
const PAGES = 0x10000 / PAGE;
const WORK_BASE = 0xC000;
const TABLET_STATUS = 0x8000;
const TABLET_POSITION = 0xA000;
/** The SF-7000's ROM socket: 16K, which its 8K ROM fills twice. */
const DISK_ROM_END = 0x4000;
const NO_RAM = new Uint8Array(0);

export class Sg1000Memory implements IMachineMemory {
  private readonly readPages: Uint8Array[] = new Array(PAGES);
  private readonly writePages: Uint8Array[] = new Array(PAGES);
  /** What an address nothing answers reads as. */
  private readonly openBus = new Uint8Array(0x10000).fill(0xFF);
  /** Where writes to ROM go. */
  private readonly sink = new Uint8Array(PAGE);

  private readonly work: Uint8Array;
  private rom: Uint8Array | null = null;
  private cartRam: Uint8Array = NO_RAM;
  private _board: SgBoard = 'plain';
  private diskUnit: Sf7000 | null = null;
  private _tablet: DrawingTablet | null = null;

  constructor(computer: boolean) {
    this.work = new Uint8Array(computer ? 0x800 : 0x400);
    if (computer) for (let a = 0; a < 0x10000; a++) this.openBus[a] = a >> 8;
    this.map();
  }

  // ── Cartridge ────────────────────────────────────────────────────────────

  /** Put an image of up to 48K in the slot, on `board` or the one it looks like. */
  insertCartridge(data: Uint8Array, board?: SgBoard): void {
    this.rom = data.slice(0, SG_CART_MAX);
    this._board = board ?? detectSgBoard(this.rom);
    this.cartRam = new Uint8Array(sgBoard(this._board).ramSize);
    this._tablet = hasTablet(this.rom) ? new DrawingTablet() : null;
    this.map();
  }

  removeCartridge(): void {
    this.rom = null;
    this._board = 'plain';
    this.cartRam = NO_RAM;
    this._tablet = null;
    this.map();
  }

  /** Plug the SF-7000 into the slot, where a cartridge would go, or take it out. */
  setDiskUnit(unit: Sf7000 | null): void {
    if (unit) this.removeCartridge();
    this.diskUnit = unit;
    this.map();
  }

  /** The SF-7000's ROM has been switched in or out. */
  diskRomPaged(): void { if (this.diskUnit) this.map(); }

  /** The image in the slot, or null. */
  get cartridgeRom(): Uint8Array | null { return this.rom; }
  get cartridgeBoard(): SgBoard { return this._board; }
  /** The drawing tablet in the cartridge, or null. */
  get tablet(): DrawingTablet | null { return this._tablet; }
  /** The board's own RAM; empty when it has none. */
  get cartridgeRam(): Uint8Array { return this.cartRam; }
  /** The machine's own RAM. */
  get workRam(): Uint8Array { return this.work; }
  /** The cartridge's RAM has taken the place of the machine's. */
  get workRamReplaced(): boolean { return this.cartRam.length > 0 && sgBoard(this._board).ramEnd > WORK_BASE; }

  private map(): void {
    const unit = this.diskUnit;
    if (unit) {
      const rom = unit.romPaged ? unit.rom : null;
      for (let p = 0; p < PAGES; p++) {
        const addr = p * PAGE;
        this.writePages[p] = unit.ram.subarray(addr, addr + PAGE);
        const at = rom ? addr % rom.length : 0;
        this.readPages[p] = rom && addr < DISK_ROM_END ? rom.subarray(at, at + PAGE) : this.writePages[p];
      }
      return;
    }
    const rom = this.rom;
    const board = sgBoard(this._board);
    // Whole kilobytes, so every page of the image is a view of it.
    const kilobytes = rom ? Math.ceil(rom.length / PAGE) : 0;
    const image = new Uint8Array(kilobytes * PAGE).fill(0xFF);
    if (rom) image.set(rom);
    for (let p = 0; p < PAGES; p++) {
      const addr = p * PAGE;
      if (this.cartRam.length > 0 && addr >= board.ramBase && addr < board.ramEnd) {
        const at = (addr - board.ramBase) % this.cartRam.length;
        this.readPages[p] = this.writePages[p] = this.cartRam.subarray(at, at + PAGE);
      } else if (addr >= WORK_BASE) {
        const at = (addr - WORK_BASE) % this.work.length;
        this.readPages[p] = this.writePages[p] = this.work.subarray(at, at + PAGE);
      } else if (this._tablet && addr >= TABLET_STATUS) {
        this.readPages[p] = addr < TABLET_POSITION ? this._tablet.statusPage : this._tablet.positionPage;
        this.writePages[p] = this.sink;
      } else {
        const at = kilobytes > 0 ? (p % kilobytes) * PAGE : addr;
        this.readPages[p] = (kilobytes > 0 ? image : this.openBus).subarray(at, at + PAGE);
        this.writePages[p] = this.sink;
      }
    }
  }

  // ── IMachineMemory ───────────────────────────────────────────────────────

  readByte(addr: number): number {
    return this.readPages[(addr >> 10) & 0x3F][addr & PAGE_MASK];
  }

  writeByte(addr: number, val: number): void {
    this.writePages[(addr >> 10) & 0x3F][addr & PAGE_MASK] = val;
    if (this._tablet !== null && (addr & 0xE000) === 0x6000) this._tablet.selectAxis(val);
  }

  readBlock(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.readByte((addr + i) & 0xFFFF);
    return out;
  }

  snapshot(): Uint8Array {
    const out = new Uint8Array(0x10000);
    for (let p = 0; p < PAGES; p++) out.set(this.readPages[p], p * PAGE);
    return out;
  }

  /** RAM that whatever is in the slot adds. */
  private get slotRam(): Uint8Array { return this.diskUnit?.ram ?? this.cartRam; }

  /** The RAM a program runs in: the slot's where it replaces the machine's or is
   *  the larger, otherwise the machine's own. */
  get mainRam(): Uint8Array { return this.slotRam.length > this.work.length ? this.slotRam : this.work; }

  getRamBank(n: number): Uint8Array { return n === 1 && this.slotRam.length > 0 ? this.slotRam : this.work; }
  get ramBankCount(): number { return this.slotRam.length > 0 ? 2 : 1; }

  reset(): void {
    this.work.fill(0);
    this.cartRam.fill(0);
  }

  // ── Snapshot state: the cartridge and both RAMs ──────────────────────────

  saveState(w: StateWriter): void {
    w.bytes(this.rom ?? NO_RAM);
    w.str(this._board);
    w.raw(this.work);
    w.raw(this.cartRam);
    if (this._tablet) w.bool(this._tablet.measuresAcross);
  }

  loadState(r: StateReader): void {
    const rom = r.bytes(SG_CART_MAX);
    const board = r.str();
    if (!isSgBoard(board)) throw new Error(`Snapshot needs a cartridge board zx84 does not know (${board})`);
    if (rom.length > 0) this.insertCartridge(rom, board);
    else this.removeCartridge();
    r.rawInto(this.work);
    r.rawInto(this.cartRam);
    this._tablet?.selectAxis(r.bool() ? 1 : 0);
  }
}
