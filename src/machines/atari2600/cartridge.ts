/**
 * The cartridge in the slot: its ROM, its RAM if it has any, and the bank
 * switching of its board (boards.ts).
 *
 * The 4K the console gives it is kept as 32 pages of 128 bytes, each of ROM, of
 * RAM to be read, or of RAM to be written. The slot has no read/write line, so a
 * board with RAM gives it two sets of addresses. A read from the writing set
 * writes too: it stores whatever the bus holds.
 *
 * A board switches banks when it sees an address, whether it is read or written,
 * and the new bank answers that same access. Three boards also watch the bus
 * while other chips have it (`listens`), as does the Supercharger.
 *
 * Two are more than ROM, RAM and switching: Activision's DPC (dpc.ts), and the
 * Supercharger (supercharger.ts), whose memory is all RAM.
 */

import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { K, boardsFor, type BoardId } from './boards.ts';
import { CART_WINDOW } from './constants.ts';
import { Dpc, DPC_DISPLAY_BYTES, DPC_REGISTERS } from './dpc.ts';
import { ROM_BANK, Supercharger } from './supercharger.ts';

const PAGE = 0x80, PAGE_BITS = 7;
const PAGES = CART_WINDOW / PAGE;
const OFFSET = CART_WINDOW - 1;
/** The address lines the console has. */
const BUS_LINES = 0x1FFF;

/** RAM on each board that has some. */
const RAM_SIZE: Readonly<Partial<Record<BoardId, number>>> = {
  f8sc: 128, f6sc: 128, f4sc: 128, fa: 256, e7: 2 * K, cv: K,
};
/** The lowest offset in the window that switches banks. */
const FIRST_SWITCH: Readonly<Partial<Record<BoardId, number>>> = {
  f8: 0xFF8, f8sc: 0xFF8, f6: 0xFF6, f6sc: 0xFF6, f4: 0xFF4, f4sc: 0xFF4,
  fa: 0xFF8, e0: 0xFE0, e7: 0xFE0, f0: 0xFF0, dpc: 0xFF8,
};
/** E7: the last of the eight banks is RAM at the bottom of the window. */
const E7_RAM_BANK = 7;

/** DPC: the program, which the display data follows. */
const DPC_PROGRAM = 8 * K;

/** The byte after an access here is the one an FE board looks at. */
const FE_TRIGGER = 0x01FE;
const UA_BANK0 = 0x0220, UA_BANK1 = 0x0240;

export class Atari2600Cartridge {
  private image: Uint8Array | null = null;
  /** What the `rom` pages are offsets in: the image, but for a Supercharger. */
  private program: Uint8Array = new Uint8Array(0);
  private dpc: Dpc | null = null;
  private supercharger: Supercharger | null = null;
  /** Seconds since the console was switched on, for a board with an oscillator. */
  seconds: () => number = () => 0;
  private ram = new Uint8Array(0);
  private id: BoardId = 'plain';
  name = '';

  /** The board watches accesses that are not to the cartridge: see `hear`. */
  listens = false;
  private firstSwitch = CART_WINDOW;
  /** What is in each page: an offset in the ROM, or -1. */
  private readonly rom = new Int32Array(PAGES);
  /** An offset in the RAM, or -1, for pages it is read and written at. */
  private readonly ramOut = new Int32Array(PAGES).fill(-1);
  private readonly ramIn = new Int32Array(PAGES).fill(-1);
  /** The bank a board of one part comes up in. */
  startBank = 0;
  /** The bank in each part of the window that switches: one for most boards,
   *  three on E0 and two on E7 (the ROM's, then the small RAM's). */
  private readonly selected = [0, 0, 0];
  /** FE: the next byte on the bus picks the bank. */
  private feArmed = false;

  get fitted(): boolean { return this.image !== null; }
  get board(): BoardId { return this.id; }
  get data(): Uint8Array | null { return this.image; }
  get ramBytes(): Uint8Array { return this.ram; }
  /** The data fetchers of a DPC, for a person to read. */
  get fetchers(): readonly { name: string; value: string; note: string }[] { return this.dpc?.describe() ?? []; }

  /** Whether an image of this many bytes is one we can run. */
  static fits(size: number): boolean { return boardsFor(size).length > 0; }

  /** Fit an image, on a board that takes its size. It comes up in `startBank`,
   *  or with no such bank given, in the last. */
  insert(data: Uint8Array, name: string, board: BoardId, startBank = -1): void {
    this.image = data.slice();
    this.supercharger = null;
    this.name = name;
    this.id = board;
    this.startBank = startBank < 0 ? this.banks - 1 : startBank;
    this.powerOn();
  }

  eject(): void {
    this.image = null;
    this.name = '';
    this.id = 'plain';
    this.powerOn();
  }

  /** Switch on. The bank a real board comes up in is a matter of luck, so most
   *  programs can start from any; see detect.ts for the rest. */
  powerOn(): void {
    const { id, image } = this;
    this.ram = new Uint8Array(RAM_SIZE[id] ?? 0);
    this.program = image ?? new Uint8Array(0);
    this.dpc = id === 'dpc' && image !== null
      ? new Dpc(image.subarray(DPC_PROGRAM, DPC_PROGRAM + DPC_DISPLAY_BYTES), () => this.seconds()) : null;
    this.supercharger = id === 'ar' && image !== null ? new Supercharger(image, this.supercharger?.tapeAt ?? -1, () => this.map()) : null;
    if (this.supercharger !== null) {
      this.ram = this.supercharger.ram;
      this.program = this.supercharger.rom;
    }
    this.listens = id === '3f' || id === 'fe' || id === 'ua' || id === 'ar';
    this.firstSwitch = FIRST_SWITCH[id] ?? CART_WINDOW;
    this.feArmed = false;
    if (id === 'e0') { this.selected[0] = 4; this.selected[1] = 5; this.selected[2] = 6; }
    else { this.selected[0] = id === 'e7' ? 0 : this.startBank; this.selected[1] = this.selected[2] = 0; }
    this.map();
  }

  // ── Banks ────────────────────────────────────────────────────────────────

  /** How many banks the image has, of the size the board switches. */
  get banks(): number {
    if (this.id === 'dpc') return DPC_PROGRAM / CART_WINDOW;
    return this.id === 'ar' ? 1 : Math.max(1, (this.image?.length ?? 0) / this.bankSize);
  }
  private get bankSize(): number {
    return this.id === 'e0' ? K : this.id === '3f' || this.id === 'e7' ? 2 * K : CART_WINDOW;
  }

  /** The banks in the window, for a person to read. */
  get banksInUse(): string {
    const [a, b, c] = this.selected;
    if (this.id === 'e0') return `${a}, ${b}, ${c}, 7`;
    if (this.id === 'e7') return `${a === E7_RAM_BANK ? 'RAM' : a}, RAM ${b}`;
    if (this.supercharger !== null) {
      const { lower, upper, loadIn, loads, canWrite } = this.supercharger;
      const bank = (n: number): string => (n === ROM_BANK ? 'loader' : `RAM ${n + 1}`);
      return `${bank(lower)}, ${bank(upper)}${canWrite ? ', can be written' : ''}; load ${loadIn} of ${loads}`;
    }
    return this.banks > 1 ? `${a} of ${this.banks}` : '0';
  }

  /** What is where in the window, from the top down: runs of pages alike. */
  layout(): { from: number; to: number; read: string; write: string }[] {
    const what = (page: number): { read: string; write: string } => {
      if (this.image === null) return { read: '(empty)', write: '(empty)' };
      if (this.dpc !== null && page * PAGE < DPC_REGISTERS) return { read: 'DPC registers', write: 'DPC registers' };
      if (this.supercharger !== null && this.ramOut[page] < 0) return { read: 'Loader', write: '-' };
      if (this.ramIn[page] >= 0) return { read: '(writes the RAM)', write: 'Cartridge RAM' };
      if (this.ramOut[page] >= 0) return { read: 'Cartridge RAM', write: '-' };
      return { read: this.banks > 1 ? `ROM bank ${Math.floor(this.rom[page] / this.bankSize)}` : 'ROM', write: '-' };
    };
    const runs: { from: number; to: number; read: string; write: string }[] = [];
    for (let page = PAGES - 1; page >= 0; page--) {
      const { read, write } = what(page), last = runs[runs.length - 1];
      if (last !== undefined && last.read === read && last.write === write) last.from = page * PAGE;
      else runs.push({ from: page * PAGE, to: page * PAGE + PAGE - 1, read, write });
    }
    return runs;
  }

  /** Fill the pages from `selected`. */
  private map(): void {
    const { id, selected, rom, ramOut, ramIn } = this;
    const size = this.image?.length ?? 0;
    ramOut.fill(-1);
    ramIn.fill(-1);
    /** Put ROM from `from` at `at`, `length` bytes. */
    const showRom = (at: number, length: number, from: number): void => {
      for (let i = 0; i < length; i += PAGE) rom[(at + i) >> PAGE_BITS] = from + i;
    };
    const showRam = (into: Int32Array, at: number, length: number, from: number): void => {
      for (let i = 0; i < length; i += PAGE) into[(at + i) >> PAGE_BITS] = from + i;
    };
    switch (id) {
      case 'e0':
        for (let part = 0; part < 3; part++) showRom(part * K, K, selected[part] * K);
        showRom(3 * K, K, size - K);
        break;
      case '3f':
        showRom(0, 2 * K, selected[0] * 2 * K);
        showRom(2 * K, 2 * K, size - 2 * K);
        break;
      case 'e7':
        showRom(0, 2 * K, selected[0] * 2 * K);
        showRom(2 * K, 2 * K, size - 2 * K);
        if (selected[0] === E7_RAM_BANK) {
          showRam(ramIn, 0, K, 0);
          showRam(ramOut, K, K, 0);
        }
        showRam(ramIn, 0x800, 0x100, K + selected[1] * 0x100);
        showRam(ramOut, 0x900, 0x100, K + selected[1] * 0x100);
        break;
      case 'cv':
        showRom(0, 2 * K, size - 2 * K);
        showRom(2 * K, 2 * K, size - 2 * K);
        showRam(ramOut, 0, K, 0);
        showRam(ramIn, K, K, 0);
        break;
      case 'ar': {
        const { lower, upper } = this.supercharger!;
        showRam(ramOut, 0, 2 * K, lower * 2 * K);
        if (upper === ROM_BANK) showRom(2 * K, 2 * K, 0);
        else showRam(ramOut, 2 * K, 2 * K, upper * 2 * K);
        break;
      }
      case 'plain':
        // A 2K image shows twice, as its A11 is not connected.
        for (let at = 0; at < CART_WINDOW; at += size || CART_WINDOW) showRom(at, size || CART_WINDOW, 0);
        break;
      default:
        showRom(0, CART_WINDOW, selected[0] * CART_WINDOW);
        if (this.ram.length > 0) {
          showRam(ramIn, 0, this.ram.length, 0);
          showRam(ramOut, this.ram.length, this.ram.length, 0);
        }
    }
  }

  private select(part: number, bank: number): void {
    if (this.selected[part] === bank) return;
    this.selected[part] = bank;
    this.map();
  }

  /** An access to a switching address, at `offset` in the window. */
  private switchAt(offset: number): void {
    switch (this.id) {
      case 'f8': case 'f8sc': case 'dpc': if (offset <= 0xFF9) this.select(0, offset - 0xFF8); break;
      case 'f6': case 'f6sc': if (offset <= 0xFF9) this.select(0, offset - 0xFF6); break;
      case 'f4': case 'f4sc': if (offset <= 0xFFB) this.select(0, offset - 0xFF4); break;
      case 'e0': if (offset <= 0xFF7) this.select((offset - 0xFE0) >> 3, offset & 7); break;
      case 'e7':
        if (offset <= 0xFE7) this.select(0, offset - 0xFE0);
        else if (offset <= 0xFEB) this.select(1, offset - 0xFE8);
        break;
      case 'f0': if (offset === 0xFF0) this.select(0, (this.selected[0] + 1) % this.banks); break;
    }
  }

  // ── Bus ──────────────────────────────────────────────────────────────────

  /** A read of the cartridge at `addr`; `bus` is what the bus last held, which
   *  an empty slot leaves there. */
  read(addr: number, bus: number): number {
    if (this.image === null) return bus;
    const offset = addr & OFFSET;
    this.supercharger?.access(addr & BUS_LINES);
    if (offset >= this.firstSwitch && this.id !== 'fa') this.switchAt(offset);
    if (this.dpc !== null) {
      this.dpc.clockRandom();
      if (offset < DPC_REGISTERS) return this.dpc.read(offset);
    }
    const page = offset >> PAGE_BITS;
    if (this.ramIn[page] >= 0) {
      this.ram[this.ramIn[page] + (offset & (PAGE - 1))] = bus;
      return bus;
    }
    const value = this.byteAt(offset);
    this.switchOnData(offset, value);
    return value;
  }

  write(addr: number, value: number): void {
    if (this.image === null) return;
    const offset = addr & OFFSET;
    this.supercharger?.access(addr & BUS_LINES);
    if (offset >= this.firstSwitch && this.id !== 'fa') this.switchAt(offset);
    if (this.dpc !== null) {
      this.dpc.clockRandom();
      if (offset < DPC_REGISTERS) this.dpc.write(offset, value);
    }
    this.supercharger?.store(offset, value);
    const page = offset >> PAGE_BITS;
    if (this.ramIn[page] >= 0) this.ram[this.ramIn[page] + (offset & (PAGE - 1))] = value;
    this.switchOnData(offset, value);
  }

  /** FA alone looks at the data too: it switches only when bit 0 is high. */
  private switchOnData(offset: number, value: number): void {
    if (this.id === 'fa' && offset >= 0xFF8 && offset <= 0xFFA && (value & 1) !== 0) this.select(0, offset - 0xFF8);
  }

  /** The byte a read of `addr` would find, with none of its effects. */
  peek(addr: number, bus: number): number {
    if (this.image === null || this.ramIn[(addr & OFFSET) >> PAGE_BITS] >= 0) return bus;
    if (this.dpc !== null && (addr & OFFSET) < DPC_REGISTERS) return this.dpc.peek(addr & OFFSET);
    return this.byteAt(addr & OFFSET);
  }

  private byteAt(offset: number): number {
    const page = offset >> PAGE_BITS, low = offset & (PAGE - 1);
    return this.ramOut[page] >= 0 ? this.ram[this.ramOut[page] + low] : this.program[this.rom[page] + low];
  }

  /** Any access on the console's bus, for a board that `listens`. */
  hear(addr: number, value: number, write: boolean): void {
    const at = addr & BUS_LINES;
    switch (this.id) {
      case 'ar':
        // It has dealt with an access to the cartridge already.
        if (at < CART_WINDOW) this.supercharger!.access(at);
        break;
      case '3f':
        if (write && at < 0x40) this.select(0, value % this.banks);
        break;
      case 'ua':
        if (at === UA_BANK0) this.select(0, 0);
        else if (at === UA_BANK1) this.select(0, 1);
        break;
      case 'fe':
        // The high half of a JSR's or RTS's address, which says where it is going.
        if (this.feArmed) this.select(0, (value & 0x20) !== 0 ? 0 : 1);
        this.feArmed = at === FE_TRIGGER;
        break;
    }
  }

  saveState(w: StateWriter): void {
    for (const bank of this.selected) w.u8(bank);
    w.bool(this.feArmed);
    if (this.supercharger !== null) this.supercharger.saveState(w);
    else w.bytes(this.ram);
    this.dpc?.saveState(w);
  }

  /** Read back the banks and RAM of the cartridge that is fitted. */
  loadState(r: StateReader): void {
    const selected = [r.u8(), r.u8(), r.u8()];
    const armed = r.bool();
    if (this.supercharger !== null) this.supercharger.loadState(r);
    else {
      const ram = r.bytes(2 * K);
      if (ram.length !== this.ram.length) throw new Error('Snapshot is corrupt (cartridge)');
      this.ram.set(ram);
    }
    this.dpc?.loadState(r);
    if (selected.some(bank => bank >= Math.max(8, this.banks))) {
      throw new Error('Snapshot is corrupt (cartridge)');
    }
    selected.forEach((bank, part) => { this.selected[part] = bank; });
    this.feArmed = armed;
    this.map();
  }
}
