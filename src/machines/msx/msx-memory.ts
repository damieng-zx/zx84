/**
 * MsxMemory — the MSX's slot-paged memory.
 *
 * The Z80's address space is four 16KB pages; each page independently selects
 * one of four *primary slots* via a 2-bit field in the 8255 PPI's port A
 * (0xA8) — bits [1:0] = page 0 (0x0000), [3:2] = page 1, [5:4] = page 2,
 * [7:6] = page 3. What each slot holds is the model's {@link MsxMemoryLayout},
 * a table naming the device behind every 16KB page of every slot.
 *
 * A primary slot may be *expanded* into four sub-slots. It then has an
 * expansion register at 0xFFFF, visible whenever that slot is selected in page
 * 3: writing stores two bits per page choosing the sub-slot, reading returns the
 * stored value inverted. None of the MSX1 models here has one, so on them 0xFFFF
 * is ordinary memory; the MSX2 has its RAM and sub-ROM in an expanded slot 3.
 *
 * MSX2 RAM sits behind a *memory mapper*: ports 0xFC–0xFF hold, for pages 0–3,
 * the number of the 16KB RAM segment that page shows wherever the mapper's slot
 * is selected.
 *
 * At reset port A = 0x00, so every page points at slot 0: the BIOS runs from ROM
 * at 0x0000 and pages RAM into the upper pages during start-up.
 * Read/write are O(1) through per-8KB-segment `readPtr`/`writePtr` views
 * rebuilt only when a slot or mapper register (or a cartridge bank) changes. 8KB
 * granularity matches the smallest mega-ROM bank.
 */

import type { IMachineMemory } from '@/machines/machine.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { MsxDiskInterface } from '@/machines/msx/peripherals/disk-interface.ts';
import {
  MsxCartridge, guessMegaRomMapper, isMegaRom, isMsxMapper, type MsxMapper,
} from '@/machines/msx/msx-cartridge.ts';

export { guessCartBase, guessMegaRomMapper, isMegaRom, MSX_MAPPERS, type MsxMapper } from '@/machines/msx/msx-cartridge.ts';

const ROM_SIZE = 0x8000;       // 32KB internal ROM (BIOS + BASIC)
const PAGE_SIZE = 0x4000;      // 16KB slot-select page
const SEG_SIZE = 0x2000;       // 8KB lookup segment
const SEGS = 8;

/**
 * What answers in one 16KB page of a slot:
 *
 *   bios            the 32KB BIOS + BASIC ROM (pages 0–1)
 *   sub-rom         the MSX2's 16KB extension ROM (page 0)
 *   firmware        an optional on-board ROM of up to 16KB
 *   cartridge       the cartridge slot
 *   ram             plain RAM, contiguous from its first page to 0xFFFF
 *   mapper          the RAM segment the page's mapper register names
 *   disk            the floppy interface: its ROM with the controller's
 *                   registers over the top of it
 *   disk-registers  the registers alone, with no ROM behind them
 *
 * A device that is not fitted (no cartridge, no firmware, no disk interface)
 * leaves its pages reading 0xFF, as `empty` does.
 */
export type MsxDevice =
  | 'empty' | 'bios' | 'sub-rom' | 'firmware' | 'cartridge'
  | 'ram' | 'mapper' | 'disk' | 'disk-registers';

/** The devices in pages 0–3 of a slot or sub-slot. */
export type MsxSlotPages = readonly [MsxDevice, MsxDevice, MsxDevice, MsxDevice];
/** A primary slot expanded into four sub-slots. */
export interface MsxExpandedSlot {
  readonly sub: readonly [MsxSlotPages, MsxSlotPages, MsxSlotPages, MsxSlotPages];
}
export type MsxSlot = MsxSlotPages | MsxExpandedSlot;
/** What a model has in its four primary slots. */
export type MsxMemoryLayout = readonly [MsxSlot, MsxSlot, MsxSlot, MsxSlot];

export const MSX_EMPTY_SLOT: MsxSlotPages = ['empty', 'empty', 'empty', 'empty'];
export const MSX_CARTRIDGE_SLOT: MsxSlotPages = ['cartridge', 'cartridge', 'cartridge', 'cartridge'];
/** The optional MSX1 floppy interface: the card decodes pages 1 and 2 alike. */
export const MSX_DISK_CARD_SLOT: MsxSlotPages = ['empty', 'disk', 'disk', 'empty'];

/** The HX-10 arrangement: 32KB ROM in slot 0, 64KB RAM in slot 2, and the rear
 *  expansion connector, which takes the floppy interface, in slot 3. */
export const MSX_DEFAULT_LAYOUT: MsxMemoryLayout = [
  ['bios', 'bios', 'empty', 'empty'],
  MSX_CARTRIDGE_SLOT,
  ['ram', 'ram', 'ram', 'ram'],
  MSX_DISK_CARD_SLOT,
];

function subSlots(slot: MsxSlot): MsxExpandedSlot['sub'] | null {
  return 'sub' in slot ? slot.sub : null;
}

/** An image cut into the 8KB views the segment lookup hands out. */
function segmentViews(data: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let off = 0; off < data.length; off += SEG_SIZE) out.push(data.subarray(off, off + SEG_SIZE));
  return out;
}

export class MsxMemory implements IMachineMemory {
  /** Internal ROM: BIOS + MSX BASIC. */
  private rom = new Uint8Array(ROM_SIZE);
  private romSegs = segmentViews(this.rom);

  /** The MSX2 sub-ROM, or null when absent (or not loaded yet). */
  private subRom: Uint8Array | null = null;
  private subRomSegs: Uint8Array[] = [];

  /** All the on-board RAM: plain RAM from {@link ramFirstPage} up, or the
   *  mapper's segments in order. */
  private readonly ram: Uint8Array;
  private readonly ramSegs: Uint8Array[];
  /** First 16KB page of plain RAM (HX-10: 0, HB-55: 3). */
  private readonly ramFirstPage: number;

  /** Whether the RAM sits behind a memory mapper, and the segment number each
   *  page's mapper register holds (as written). */
  readonly hasMapper: boolean;
  private readonly mapper = new Uint8Array(4);

  /** Optional on-board firmware ROM (HB-55 Personal Data Bank, 8KB; HB-55P,
   *  16KB). Held as a whole 16KB page, 0xFF-padded. */
  private firmware: Uint8Array | null = null;
  private firmwareSegs: Uint8Array[] = [];
  /** The 16KB page the model's firmware ROM occupies, or null when it has none. */
  readonly firmwarePage: number | null;
  /** Whether the model takes a sub-ROM. */
  readonly takesSubRom: boolean;

  /** Primary-slot select register (PPI port A): 2 bits per page. */
  private primarySlot = 0;

  /** Expansion register of each primary slot (2 bits per page), as stored; the
   *  CPU reads the complement back at 0xFFFF. All zero at reset. */
  private readonly subSlot = new Uint8Array(4);
  /** Segments served by the expansion-register slow path (only ever segment 7,
   *  when the slot selected in page 3 is expanded), and that segment's normal
   *  read/write views. */
  private readonly expSeg = new Uint8Array(SEGS);
  private expRead: Uint8Array | null = null;
  private expWrite: Uint8Array | null = null;

  /** The cartridge (empty when its `rom` is null). */
  readonly cart = new MsxCartridge();
  /** Segments where a CPU write reaches the cartridge (its slot selected there
   *  and a mega-ROM mounted: bank registers, SRAM, the SCC). */
  private readonly cartWriteSeg = new Uint8Array(SEGS);
  /** Segments whose reads go through the cartridge's slow path (the SCC). */
  private readonly cartSlowSeg = new Uint8Array(SEGS);

  /** The floppy disk interface, or null when not fitted. */
  private disk: MsxDiskInterface | null = null;
  /** Segments whose accesses are routed to {@link disk}: 1 = its registers over
   *  its ROM, 2 = its registers with nothing behind them. */
  private readonly diskSeg = new Uint8Array(SEGS);

  /** Per-segment read source (8KB view) or null when unmapped (reads 0xFF). */
  private readonly readPtr: (Uint8Array | null)[] = new Array(SEGS).fill(null);
  /** Per-segment write target (8KB view) or null when read-only/empty. */
  private readonly writePtr: (Uint8Array | null)[] = new Array(SEGS).fill(null);

  /** `ramKB` is only needed for a mapper; plain RAM's size follows from the
   *  pages the layout gives it. */
  constructor(
    private readonly layout: MsxMemoryLayout = MSX_DEFAULT_LAYOUT,
    ramKB = 0,
    private readonly ramAtPowerOn: 'zero' | 'chequered' = 'zero',
  ) {
    const pageOf = (device: MsxDevice): number | null => {
      let first: number | null = null;
      for (const slot of layout) {
        for (const pages of subSlots(slot) ?? [slot as MsxSlotPages]) {
          const page = pages.indexOf(device);
          if (page >= 0 && (first === null || page < first)) first = page;
        }
      }
      return first;
    };
    this.hasMapper = pageOf('mapper') !== null;
    this.firmwarePage = pageOf('firmware');
    this.takesSubRom = pageOf('sub-rom') !== null;
    this.ramFirstPage = pageOf('ram') ?? 0;
    this.ram = new Uint8Array(this.hasMapper ? ramKB * 1024 : (4 - this.ramFirstPage) * PAGE_SIZE);
    this.ramSegs = segmentViews(this.ram);
    this.powerOnRam();
    this.rebuild();
  }

  /** Fill the RAM with what the model's chips hold at power-on. */
  private powerOnRam(): void {
    if (this.ramAtPowerOn === 'zero') { this.ram.fill(0); return; }
    for (let a = 0; a < this.ram.length; a++) this.ram[a] = (a ^ (a >> 8)) & 1 ? 0xFF : 0x00;
  }

  /** Install the internal ROM image and remap: 32KB of BIOS + BASIC (padded
   *  when shorter), followed on an MSX2 by an optional 16KB sub-ROM. A bare
   *  32KB image leaves the sub-ROM that is there in place. */
  loadROM(data: Uint8Array): void {
    this.rom = new Uint8Array(ROM_SIZE);
    this.rom.set(data.subarray(0, ROM_SIZE));
    this.romSegs = segmentViews(this.rom);
    if (this.takesSubRom && data.length >= ROM_SIZE + PAGE_SIZE) {
      this.loadSubRom(data.subarray(ROM_SIZE, ROM_SIZE + PAGE_SIZE));
    }
    this.rebuild();
  }

  /** Install the MSX2 sub-ROM, up to 16KB (models that take one only). */
  loadSubRom(data: Uint8Array): void {
    if (!this.takesSubRom) return;
    this.subRom = new Uint8Array(PAGE_SIZE).fill(0xFF);
    this.subRom.set(data.subarray(0, PAGE_SIZE));
    this.subRomSegs = segmentViews(this.subRom);
    this.rebuild();
  }

  get hasSubRom(): boolean { return this.subRom !== null; }

  /** Live view of the sub-ROM (debug/memory viewer), or null. */
  getSubRom(): Uint8Array | null { return this.subRom; }

  /** Install the on-board firmware ROM, up to 16KB (models with a firmware page only). */
  loadFirmware(data: Uint8Array): void {
    if (this.firmwarePage === null) return;
    this.firmware = new Uint8Array(PAGE_SIZE).fill(0xFF);
    this.firmware.set(data.subarray(0, PAGE_SIZE));
    this.firmwareSegs = segmentViews(this.firmware);
    this.rebuild();
  }

  get hasFirmware(): boolean { return this.firmware !== null; }

  /** Live view of the firmware ROM (debug/memory viewer), or null. */
  getFirmware(): Uint8Array | null { return this.firmware; }

  /** Write the PPI port-A primary-slot select register and remap. */
  setPrimarySlots(val: number): void {
    this.primarySlot = val & 0xFF;
    this.rebuild();
  }

  /** Current primary-slot register (debug/memory viewer). */
  getPrimarySlot(): number { return this.primarySlot; }

  /** Write mapper register `page` (port 0xFC + page): the RAM segment the page
   *  shows. Nothing listens on a model without a mapper. */
  setMapper(page: number, val: number): void {
    if (!this.hasMapper) return;
    this.mapper[page & 3] = val & 0xFF;
    this.rebuild();
  }

  /** Mapper register `page` as port 0xFC + page reads back: the bits that can
   *  name a segment, with the rest high. 0xFF on a model without a mapper. */
  getMapper(page: number): number {
    if (!this.hasMapper) return 0xFF;
    const mask = this.ramBankCount - 1;
    return (this.mapper[page & 3] & mask) | (~mask & 0xFF);
  }

  /** The RAM segment page `page` shows through the mapper. */
  private mapperSegment(page: number): number { return this.mapper[page] % this.ramBankCount; }

  /** Fit (or, with null, remove) the floppy disk interface. */
  setDiskInterface(disk: MsxDiskInterface | null): void {
    this.disk = disk;
    this.rebuild();
  }

  get hasDiskInterface(): boolean { return this.disk !== null; }

  /** Live 32KB view of the internal ROM (debug/memory viewer). */
  getRom(): Uint8Array { return this.rom; }

  /** Mount a cartridge ROM into the cartridge slot: a mega-ROM gets its mapper
   *  (`mapper`, else guessed from the code), a plain ROM is placed by its
   *  header. A reset afterwards lets the BIOS slot scan find and auto-run it. */
  insertCartridge(data: Uint8Array, mapper?: MsxMapper): void {
    const rom = data.length > 0 ? data : null;
    const type: MsxMapper = rom === null ? 'plain'
      : mapper !== undefined ? mapper
      : isMegaRom(rom) ? guessMegaRomMapper(rom) : 'plain';
    this.cart.insert(rom, type);
    this.rebuild();
  }

  /** Remove any mounted cartridge. */
  removeCartridge(): void {
    this.cart.insert(null, 'plain');
    this.rebuild();
  }

  get hasCartridge(): boolean { return this.cart.rom !== null; }
  get cartridgeSize(): number { return this.cart.rom?.length ?? 0; }
  /** The mounted cartridge's mapper ('plain' when none or unbanked). */
  get cartridgeMapper(): MsxMapper { return this.cart.mapper; }
  /** The mounted cartridge image, or null. */
  get cartridgeRom(): Uint8Array | null { return this.cart.rom; }

  /** Whether the cartridge decodes any part of 16KB page `page` (0–3). */
  cartCoversPage(page: number): boolean {
    return this.cart.seg[page * 2] !== null || this.cart.seg[page * 2 + 1] !== null;
  }

  /** A CPU write into the cartridge slot of a mega-ROM. */
  private cartWrite(addr: number, val: number): void {
    if (this.cart.write(addr, val)) this.rebuild();
  }

  /** Re-read the cartridge's views (after a snapshot restore changed them). */
  refreshCartridge(): void { this.rebuild(); }

  /** The device selected in 16KB page `page`, fitted or not. */
  private selected(page: number): MsxDevice {
    const slot = (this.primarySlot >> (page * 2)) & 3;
    const contents = this.layout[slot];
    const sub = subSlots(contents);
    return (sub ? sub[(this.subSlot[slot] >> (page * 2)) & 3] : contents as MsxSlotPages)[page];
  }

  /** Rebuild the per-segment read/write views from the slot and mapper registers. */
  private rebuild(): void {
    for (let page = 0; page < 4; page++) {
      const device = this.selected(page);
      this.mapSegment(page * 2, page, device);
      this.mapSegment(page * 2 + 1, page, device);
    }
    const top = this.isExpanded((this.primarySlot >> 6) & 3);
    this.expSeg[7] = top ? 1 : 0;
    if (top) {
      // 0xFFFF belongs to the expansion register, so the top segment goes
      // through the slow path; its normal contents are kept aside.
      this.expRead = this.readPtr[7];
      this.expWrite = this.writePtr[7];
      this.readPtr[7] = null;
      this.writePtr[7] = null;
    }
  }

  /** Point segment `seg` (half of `page`) at `device`. */
  private mapSegment(seg: number, page: number, device: MsxDevice): void {
    const half = seg & 1;
    let read: Uint8Array | null = null;
    let write: Uint8Array | null = null;
    this.cartWriteSeg[seg] = 0;
    this.cartSlowSeg[seg] = 0;
    this.diskSeg[seg] = 0;
    switch (device) {
      case 'ram':
        read = write = this.ramSegs[seg - this.ramFirstPage * 2];
        break;
      case 'mapper':
        read = write = this.ramSegs[this.mapperSegment(page) * 2 + half];
        break;
      case 'bios':
        read = this.romSegs[seg];
        break;
      case 'sub-rom':
        read = this.subRomSegs[half] ?? null;
        break;
      case 'firmware':
        // An 8KB image leaves the upper half reading 0xFF.
        read = this.firmwareSegs[half] ?? null;
        break;
      case 'cartridge':
        // Read-only here: a mega-ROM's bank registers, SRAM and SCC catch CPU
        // writes anywhere in the slot, and the SCC window reads through the
        // cartridge's slow path.
        if (this.cart.isMega) this.cartWriteSeg[seg] = 1;
        if (this.cart.slow[seg]) this.cartSlowSeg[seg] = 1;
        else read = this.cart.seg[seg];
        break;
      case 'disk':
        // The first half of the Disk BASIC ROM is plain read-only memory; the
        // second carries the controller's registers, so every access there is
        // routed through the interface (null pointer = slow path).
        if (this.disk === null) break;
        if (half === 0) read = this.disk.getRom().subarray(0, SEG_SIZE);
        else this.diskSeg[seg] = 1;
        break;
      case 'disk-registers':
        if (this.disk !== null && half === 1) this.diskSeg[seg] = 2;
        break;
    }
    this.readPtr[seg] = read;
    this.writePtr[seg] = write;
  }

  /** What 16KB page `page` (0-3) shows: its primary slot, the sub-slot when that
   *  slot is expanded, the device answering there ('empty' when it is not
   *  fitted), and the RAM segment when that is the mapper. */
  pageSource(page: number): { slot: number; subSlot: number | null; device: MsxDevice; segment: number | null } {
    const slot = (this.primarySlot >> (page * 2)) & 3;
    const device = this.selected(page);
    const fitted = device === 'sub-rom' ? this.subRom !== null
      : device === 'firmware' ? this.firmware !== null
        : device === 'cartridge' ? this.cartCoversPage(page)
          : device === 'disk' || device === 'disk-registers' ? this.disk !== null
            : true;
    return {
      slot,
      subSlot: this.isExpanded(slot) ? (this.subSlot[slot] >> (page * 2)) & 3 : null,
      device: fitted ? device : 'empty',
      segment: device === 'mapper' ? this.mapperSegment(page) : null,
    };
  }

  /** Whether primary slot `slot` is expanded into four sub-slots on this model. */
  isExpanded(slot: number): boolean {
    return subSlots(this.layout[slot]) !== null;
  }

  /** The expansion register of primary slot `slot` as the CPU reads it back at
   *  0xFFFF (the complement of the stored value), or 0xFF if not expanded. */
  getExpansionRegister(slot: number): number {
    return this.isExpanded(slot) ? (~this.subSlot[slot]) & 0xFF : 0xFF;
  }

  /** Slow-path read of the top segment of an expanded page 3. */
  private readTop(addr: number): number {
    if (addr === 0xFFFF) return (~this.subSlot[(this.primarySlot >> 6) & 3]) & 0xFF;
    return this.expRead ? this.expRead[addr & 0x1FFF] : 0xFF;
  }

  /** Write to the expansion register (0xFFFF) of the slot selected in page 3. */
  private writeTop(addr: number, val: number): void {
    if (addr === 0xFFFF) {
      this.subSlot[(this.primarySlot >> 6) & 3] = val & 0xFF;
      this.rebuild();
    } else if (this.expWrite) {
      this.expWrite[addr & 0x1FFF] = val & 0xFF;
    } else if (this.cartWriteSeg[7]) {
      this.cartWrite(addr, val & 0xFF);
    }
  }

  /** Read a segment routed to the disk interface. */
  private diskRead(seg: number, addr: number, peek: boolean): number {
    const disk = this.disk!;
    if (this.diskSeg[seg] === 2 && !disk.isRegister(addr)) return 0xFF;
    return peek ? disk.peek(addr) : disk.read(addr);
  }

  // ── IMachineMemory ───────────────────────────────────────────────────────

  readByte(addr: number): number {
    addr &= 0xFFFF;
    const seg = addr >> 13;
    const ptr = this.readPtr[seg];
    if (ptr) return ptr[addr & 0x1FFF];
    if (this.expSeg[seg]) return this.readTop(addr);
    if (this.cartSlowSeg[seg]) return this.cart.read(addr);
    return this.diskSeg[seg] ? this.diskRead(seg, addr, false) : 0xFF;
  }

  /** Read with no side effects: the disk controller's registers (a data-register
   *  read pops a byte) read as 0xFF. For debug views and the disassembler. */
  peekByte(addr: number): number {
    addr &= 0xFFFF;
    const seg = addr >> 13;
    const ptr = this.readPtr[seg];
    if (ptr) return ptr[addr & 0x1FFF];
    if (this.expSeg[seg]) return this.readTop(addr);
    if (this.cartSlowSeg[seg]) return this.cart.peek(addr);
    return this.diskSeg[seg] ? this.diskRead(seg, addr, true) : 0xFF;
  }

  writeByte(addr: number, val: number): void {
    addr &= 0xFFFF;
    const seg = addr >> 13;
    const ptr = this.writePtr[seg];
    if (ptr) ptr[addr & 0x1FFF] = val & 0xFF;
    else if (this.expSeg[seg]) this.writeTop(addr, val);
    else if (this.cartWriteSeg[seg]) this.cartWrite(addr, val & 0xFF);
    else if (this.diskSeg[seg]) this.disk!.write(addr, val & 0xFF);
  }

  readBlock(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.peekByte((addr + i) & 0xFFFF);
    return out;
  }

  /** Fresh 64KB copy of the current paged address space (debug/snapshot). */
  snapshot(): Uint8Array {
    const out = new Uint8Array(0x10000);
    for (let seg = 0; seg < SEGS; seg++) {
      const ptr = this.readPtr[seg];
      if (ptr) out.set(ptr, seg * SEG_SIZE);
      else if (this.expSeg[seg]) {
        for (let i = 0; i < SEG_SIZE; i++) out[seg * SEG_SIZE + i] = this.readTop(seg * SEG_SIZE + i);
      } else if (this.cartSlowSeg[seg]) {
        for (let i = 0; i < SEG_SIZE; i++) out[seg * SEG_SIZE + i] = this.cart.peek(seg * SEG_SIZE + i);
      } else if (this.diskSeg[seg]) {
        for (let i = 0; i < SEG_SIZE; i++) out[seg * SEG_SIZE + i] = this.diskRead(seg, seg * SEG_SIZE + i, true);
      } else out.fill(0xFF, seg * SEG_SIZE, (seg + 1) * SEG_SIZE);
    }
    return out;
  }

  getRamBank(n: number): Uint8Array {
    const count = this.ramBankCount;
    const base = (((n % count) + count) % count) * PAGE_SIZE;
    return this.ram.subarray(base, base + PAGE_SIZE);
  }

  /** The on-board RAM presented as 16K banks (HX-10: 4, HB-55: 1); with a
   *  mapper, its segments. */
  get ramBankCount(): number { return this.ram.length / PAGE_SIZE; }

  /** Fresh 64KB image of the RAM at its CPU addresses, regardless of current
   *  slot paging — where a running program keeps its code/data, and the address
   *  space BASIC's tables are parsed from. Plain RAM leaves the pages below it
   *  zero; mapped RAM shows the segment each page's register names. */
  ramSnapshot(): Uint8Array {
    const out = new Uint8Array(0x10000);
    if (this.hasMapper) {
      for (let page = 0; page < 4; page++) out.set(this.getRamBank(this.mapperSegment(page)), page * PAGE_SIZE);
    } else out.set(this.ram, this.ramFirstPage * PAGE_SIZE);
    return out;
  }

  /** Fresh copy of just the physical RAM (HX-10: 64KB, HB-55: 16KB). */
  ramBytes(): Uint8Array { return this.ram.slice(); }

  reset(): void {
    this.powerOnRam();
    this.primarySlot = 0;
    this.subSlot.fill(0);
    this.mapper.fill(0);      // the BIOS sets every page's segment before it uses RAM
    this.cart.resetBanks();   // /RESET reaches the cartridge (SRAM keeps its contents)
    this.rebuild();
  }

  // ── Snapshot state ───────────────────────────────────────────────────────

  /** The RAM, the slot and sub-slot registers, the mapper's registers on a
   *  model that has one, and the cartridge:
   *  its image, mapper and the 8KB ROM bank each segment shows (-1 = none).
   *  The bank registers, SRAM and SCC follow in the cartridge's own
   *  extension ({@link MsxCartridge.saveExtra}), which the machine appends
   *  to the same section. The machine's own ROMs are not state. */
  saveState(w: StateWriter): void {
    w.raw(this.ram);
    w.u8(this.primarySlot);
    w.raw(this.subSlot);
    if (this.hasMapper) w.raw(this.mapper);
    const cart = this.cart.rom;
    w.bool(cart !== null);
    if (!cart) return;
    w.bytes(cart);
    w.str(this.cart.mapper);
    for (let seg = 0; seg < SEGS; seg++) w.i32(this.cart.blockIndex(seg));
  }

  /** Restore what {@link saveState} wrote, cartridge included (inserted
   *  without the power-cycle a user insert makes). */
  loadState(r: StateReader): void {
    r.rawInto(this.ram);
    this.primarySlot = r.u8();
    r.rawInto(this.subSlot);
    if (this.hasMapper) r.rawInto(this.mapper);
    if (r.bool()) {
      const image = r.bytes(1 << 23);
      const mapper = r.str();
      if (!isMsxMapper(mapper)) throw new Error(`Snapshot cartridge mapper ${mapper} is not supported`);
      this.cart.insert(image, mapper);
      const banks: number[] = [];
      for (let seg = 0; seg < SEGS; seg++) banks.push(r.i32());
      this.cart.applyBlockIndices(banks);
    } else {
      this.cart.insert(null, 'plain');
    }
    this.rebuild();
  }
}
