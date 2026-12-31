/**
 * ZX Spectrum memory subsystem with 128K bank switching.
 *
 * The Z80's view of memory is a single flat 64KB Uint8Array (`_flat`), which
 * is also the source of truth for all CPU memory access. RAM banks not
 * currently mapped into a slot live in `_ramBanks[]` as cold storage.
 *
 * Bank switching is a 16KB copy: flush the live slot back to its cold bank,
 * then copy the incoming bank from cold into the flat. Cost ~5µs per switch;
 * the win is the hot path collapses from `slots[addr>>>14][addr&0x3FFF]`
 * (two array loads) to `flat[addr&0xFFFF]` (one array load), which dominates
 * memory access cost.
 *
 * For external readers that want a specific RAM bank (snapshot save, debug
 * tools, screen renderer), `getRamBank(n)` returns a live view: a subarray
 * of `_flat` if the bank is currently mapped, otherwise the cold storage.
 * Writes through the returned view go to the live memory either way.
 */

import type { SpectrumModel } from '@/models.ts';
import { isTimexClass, isTimex2068Class, pagingScheme, ramBankCountFor, type PagingScheme } from '@/machines/spectrum/models.ts';
import { CHUNK_SIZE, TimexMmu } from '@/machines/spectrum/timex-mmu.ts';
import type { IMachineMemory } from '@/machines/machine.ts';
import { BANK_SIZE } from '@/utils/bank-size.ts';

/** Size of a single RAM bank or ROM page (16 KB). Re-exported from the neutral
 *  utils constant so existing importers of `@/machines/spectrum/memory.ts` keep
 *  working. */
export { BANK_SIZE };

/** Special paging all-RAM bank configurations (indexed by mode 0-3). */
export const SPECIAL_MODES: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 1, 2, 3],
  [4, 5, 6, 7],
  [4, 5, 6, 3],
  [4, 7, 6, 3],
];

/**
 * Minimal interface for reading from the Z80 paged address space. Defined on
 * the machine SPI (`@/machines/machine.ts`); `SpectrumMemory` implements it.
 */
export class SpectrumMemory implements IMachineMemory {
  /** The Z80's flat 64KB view. Source of truth for all CPU memory access.
   *  Hot-path callers (io-ports.ts) capture this once and index directly. */
  readonly flat = new Uint8Array(0x10000);
  // Paging replaces bytes, never the flat buffer. Cache views by slot, not
  // by bank number, so a screen switch still takes effect mid-scanline.
  private readonly slotViews = Array.from({ length: 4 }, (_, s) =>
    this.flat.subarray(s * BANK_SIZE, (s + 1) * BANK_SIZE));

  /** 16KB cold storage (8 banks; 32 on the Pentagon 512, 64 on the 1024) for unmapped RAM banks. When a bank is currently
   *  mapped (`_slotBank[s] === n`), the live data lives in flat — this array
   *  is stale until the bank is flushed back on switch. Use `getRamBank()`
   *  for an always-correct accessor. */
  private _ramBanks: Uint8Array[];

  /** ROM pages: 2 for 48K/128K/+2, 4 for +2A/+3 */
  romPages: Uint8Array[];

  /** Which bank is mapped in each slot. Values: 0-7 = RAM bank, -1 = ROM or
   *  external overlay (not flushed back on switch). */
  private _slotBank = new Int8Array(4).fill(-1);

  /** Per-slot flag: 1 when the slot maps the RAM bank currently being
   *  displayed (bank 5, or bank 7 when 7FFD bit 3 is set). The write8 hot
   *  path uses it to flush the beam before any write to screen memory,
   *  whichever window (0x4000, or 0xC000 with bank 5/7 paged) it goes
   *  through. Stable reference; kept in sync with slots and port7FFD. */
  readonly slotIsScreen = new Uint8Array(4);

  /** Per-slot alias index for write-through. When two slots map the same RAM
   *  bank (e.g. currentBank=5 puts bank 5 into both slot 1 and slot 3),
   *  writes through one slot must reflect in the other — real hardware sees
   *  both windows as the same physical chip. slotAlias[s] holds the slot
   *  index of the mirror, or -1 if no alias. Captured by io-ports.ts so the
   *  write hot path can mirror with a single branch + one extra store. */
  readonly slotAlias = new Int8Array(4).fill(-1);

  /** External overlay buffer set by setSlot0 (Multiface / VTX). Retained so
   *  restoreSlot0 can sync flat[0..0x4000] back to it before reloading. */
  private _overlayBuffer: Uint8Array | null = null;

  /** Current port 0x7FFD value */
  port7FFD = 0;

  /** Current port 0x1FFD value (+2A only) */
  port1FFD = 0;

  /** Last value written to port 0xEFF7 (Pentagon 1024 only). Bit 2 set = plain
   *  128K mode (D5/D6/D7 of 7FFD stop extending the page number); clear = the
   *  full 1MB. Bit 3 maps writable RAM bank 0 over 0x0000 (ramAtZero). The turbo
   *  bit and the video-mode bits are latched here but have no effect yet.
   *  Cleared by reset. */
  portEFF7 = 0;

  /** Scorpion ZS-256 Turbo+ clock latch: true runs the CPU at 7 MHz. Set by an
   *  IN from the 7FFD address, cleared by an IN from 1FFD and by reset. Kept
   *  with the paging registers so the SZX writer, which is handed the memory,
   *  can carry it. */
  cpuTurbo = false;

  /** The Timex SCLD's horizontal mapper (ports 0xF4 / 0xFF bit 7): 8K chunks of the
   *  address space swapped for the dock or the EXROM (for nothing at all on a TC2048,
   *  which has neither). Null on every other model. */
  readonly timexMmu: TimexMmu | null;

  /** How 7FFD (and, on the Scorpion, 1FFD) form the RAM and ROM page numbers. */
  readonly scheme: PagingScheme;

  /** True while slot 0 maps RAM bank 0 instead of ROM and is writable: Scorpion
   *  1FFD bit 0. (The +2A's all-RAM special paging is tracked separately.) */
  ramAtZero = false;

  /** Whether paging is locked (bit 5 of 0x7FFD) */
  pagingLocked = false;

  /** Which RAM bank is paged in at 0xC000 */
  currentBank = 0;

  /** Which ROM page is active */
  currentROM = 0;

  /** True = 128K-class mode, false = 48K mode */
  is128K: boolean;

  /** True for the 16K Spectrum: slots 2/3 (0x8000-0xFFFF) are unpopulated. */
  is16K: boolean;

  /** True when +2A special all-RAM paging is active */
  specialPaging = false;

  /** True when an external peripheral (e.g. VTX-5000) has overridden slot 0.
   *  Suppresses ROM updates to slot 0 during bank switches. */
  externalRomPaged = false;

  /** Fires after every slot mapping change so external caches (notably the
   *  Contention slot mask) can refresh. Null when no listener is wired. */
  onSlotsChanged: (() => void) | null = null;

  constructor(model: SpectrumModel, opts?: { hasBanking?: boolean; romPageCount?: number; is16K?: boolean; ramBankCount?: number }) {
    this.is128K = opts?.hasBanking ?? (model !== 'zx48k' && model !== 'zx16k');
    this.is16K = opts?.is16K ?? (model === 'zx16k');
    this.scheme = pagingScheme(model);
    this.timexMmu = isTimexClass(model) ? new TimexMmu(this.flat, isTimex2068Class(model)) : null;

    // Create the RAM banks (cold storage)
    this._ramBanks = [];
    const bankCount = opts?.ramBankCount ?? ramBankCountFor(model);
    for (let i = 0; i < bankCount; i++) {
      this._ramBanks.push(new Uint8Array(BANK_SIZE));
    }

    // Create ROM pages
    const romCount = opts?.romPageCount ?? (this.is128K ? 2 : 1);
    const allocCount = Math.max(2, romCount);
    this.romPages = [];
    for (let i = 0; i < allocCount; i++) {
      this.romPages.push(new Uint8Array(BANK_SIZE));
    }

    // Establish the initial slot mapping from the default paging state.
    // For 128K-class this is [ROM, bank 5, bank 2, bank 0]; for 48K the
    // same shape using the single ROM. For 16K, slots 2/3 are filled 0xFF
    // (open bus). Without this, bankAt/getRamBank/screenBank would all
    // report 'not mapped' until the first bankSwitch or applyBanking.
    this._resyncAllSlots();
  }

  // ── Paged memory access ───────────────────────────────────────────────

  /** Read one byte from the Z80 address space. */
  readByte(addr: number): number {
    return this.flat[addr & 0xFFFF];
  }

  /** Write one byte into the Z80 address space (no ROM protection — callers
   *  handle that; io-ports.ts gates writes before calling).
   *  Mirrors aliased writes so two slots mapping the same bank stay coherent. */
  writeByte(addr: number, val: number): void {
    addr &= 0xFFFF;
    const v = val & 0xFF;
    this.flat[addr] = v;
    const alias = this.slotAlias[addr >>> 14];
    if (alias >= 0) this.flat[(alias << 14) | (addr & 0x3FFF)] = v;
  }

  /** Read a block of bytes from the Z80 address space into a new Uint8Array. */
  readBlock(addr: number, len: number): Uint8Array {
    const result = new Uint8Array(len);
    for (let i = 0; i < len; i++) result[i] = this.flat[(addr + i) & 0xFFFF];
    return result;
  }

  /** Return a live view into a 16KB slot (always reflects current state). */
  getSlot(slot: number): Uint8Array {
    return this.slotViews[slot];
  }

  /**
   * True when slot 0 currently maps the 48K BASIC ROM (the one that contains
   * LD-BYTES / SA-BYTES). Used by tape ROM traps to verify we're really
   * about to execute the Spectrum's standard tape routine, not a custom
   * routine running from a RAM bank that happens to live at the same address.
   *
   * Page layout: the 48K BASIC ROM is always the LAST entry in romPages.
   *  - 16K/48K (1 page):       page 0
   *  - Ferranti 128/+2 (2):    page 1
   *  - Amstrad +2A/+3 (4):     page 3
   *
   * Returns false when special all-RAM paging is active (+2A/+3) or when an
   * external ROM (Multiface, VTX-5000) has been paged into slot 0.
   */
  isBasicRomActive(): boolean {
    if (this.specialPaging || this.externalRomPaged || this.ramAtZero) return false;
    // The 2068's HOME ROM is not the 48K's: its tape routines moved into the EXROM. A
    // TC2048's is, while nothing is swapped over it (or over the RAM it would load to).
    if (this.timexMmu !== null) return !this.timexMmu.hasExrom && this.timexMmu.engagedMask === 0;
    if (!this.is128K) return true;
    return this.currentROM === this.basicRomPage;
  }

  /** Index of the 48K BASIC ROM page: the last page on every machine except the
   *  Scorpion, whose 64K ROM is 128K menu / 48K BASIC / service monitor / TR-DOS. */
  get basicRomPage(): number {
    return this.scheme === 'scorpion' ? 1 : this.romPages.length - 1;
  }

  /** True for the +2A/+3 style of four 16K ROM pages (1FFD bit 2 | 7FFD bit 4);
   *  the Scorpion also has four pages but selects them with 1FFD bit 1. */
  get hasPlus2ARoms(): boolean {
    return this.romPages.length === 4 && this.scheme !== 'scorpion';
  }

  /** ROM page selected by a 7FFD / 1FFD pair on this machine. */
  romIndexFor(val7FFD: number, val1FFD: number): number {
    // Scorpion: 1FFD D1 selects the service ROM (page 2) whatever 7FFD D4 says,
    // otherwise 7FFD D4 picks the 128K menu (0) or 48K BASIC (1). TR-DOS (page 3)
    // is not port-selected: the Beta Disk's M1 trap maps it in.
    if (this.scheme === 'scorpion') return (val1FFD & 0x02) !== 0 ? 2 : (val7FFD >> 4) & 1;
    if (this.romPages.length === 4) return (((val1FFD >> 2) & 1) << 1) | ((val7FFD >> 4) & 1);
    return (val7FFD >> 4) & 1;
  }

  // ── Screen bank ───────────────────────────────────────────────────────

  /**
   * Return the 16KB RAM bank used for the current display.
   * Live view if mapped (almost always — bank 5 is in slot 1 in normal
   * paging), cold storage otherwise (bank 7 when not currently mapped).
   */
  get screenBank(): Uint8Array {
    const bank = (this.port7FFD & 0x08) ? 7 : 5;
    return this.getRamBank(bank);
  }

  // ── Slot management ───────────────────────────────────────────────────

  /**
   * Overlay slot 0 with an external buffer (Multiface / VTX-5000).
   *
   * Flushes the current slot 0 (if RAM) back to its cold bank, copies the
   * overlay into the flat, and remembers the overlay reference so
   * restoreSlot0 can sync CPU writes back to it.
   */
  setSlot0(overlay: Uint8Array): void {
    this._flushSlot(0);
    this.flat.set(overlay.subarray(0, BANK_SIZE), 0);
    this._overlayBuffer = overlay;
    this._slotBank[0] = -1;
    this._refreshAliases();
    if (this.onSlotsChanged !== null) this.onSlotsChanged();
  }

  /**
   * Restore slot 0 from current paging state, syncing any CPU writes that
   * landed in flat[0..0x4000] back to the overlay buffer first so the
   * peripheral can extract them.
   */
  restoreSlot0(): void {
    if (this._overlayBuffer !== null) {
      this._overlayBuffer.set(this.flat.subarray(0, BANK_SIZE));
      this._overlayBuffer = null;
    }
    if (this.externalRomPaged) return; // external ROM manages its own slot 0
    if (this.specialPaging) {
      const bank = SPECIAL_MODES[(this.port1FFD >> 1) & 3][0];
      this._loadSlot(0, this._ramBanks[bank], bank);
    } else if (this.ramAtZero) {
      this._loadSlot(0, this._ramBanks[0], 0);
    } else {
      this._loadSlot(0, this.romPages[this.currentROM], -1);
    }
    if (this.onSlotsChanged !== null) this.onSlotsChanged();
  }

  /** Flush the live contents of `slot` back to cold storage if it currently
   *  maps a RAM bank. No-op for ROM/overlay slots. */
  private _flushSlot(slot: number): void {
    const bank = this._slotBank[slot];
    if (bank < 0) return;
    this._ramBanks[bank].set(this.slotViews[slot]);
  }

  /** Copy `src` into the flat at `slot`, recording the bank index (-1 for ROM/overlay). */
  private _loadSlot(slot: number, src: Uint8Array, bank: number): void {
    this.flat.set(src.subarray(0, BANK_SIZE), slot << 14);
    this._slotBank[slot] = bank;
    this._refreshAliases();
  }

  /** Recompute slotAlias from current _slotBank. For each RAM-mapped slot,
   *  find any other slot mapping the same bank — that's its write-through
   *  mirror. The Spectrum's paging matrix never produces 3-way aliases
   *  (special-paging mode tables are all-unique; normal paging only aliases
   *  slot 3 with whichever of slots 1 or 2 matches currentBank), so a
   *  simple pairwise scan is exact. */
  private _refreshAliases(): void {
    this._refreshScreenSlots();
    this.slotAlias.fill(-1);
    for (let i = 0; i < 4; i++) {
      const bank = this._slotBank[i];
      if (bank < 0) continue;
      for (let j = i + 1; j < 4; j++) {
        if (this._slotBank[j] === bank) {
          this.slotAlias[i] = j;
          this.slotAlias[j] = i;
          break;
        }
      }
    }
  }

  /** Recompute slotIsScreen from _slotBank and the 7FFD screen bit. */
  private _refreshScreenSlots(): void {
    const screen = (this.port7FFD & 0x08) ? 7 : 5;
    for (let i = 0; i < 4; i++) this.slotIsScreen[i] = this._slotBank[i] === screen ? 1 : 0;
  }

  /** Swap the bank mapped in `slot` to a new RAM bank, flushing old to cold
   *  if it was a RAM bank. Skips entirely if the bank is already mapped here.
   *
   *  If `newBank` is already live in another slot (bank aliasing — e.g.
   *  currentBank=5 maps bank 5 into both slot 1 and slot 3), source the new
   *  contents from that live slot rather than the (potentially stale) cold
   *  storage. This is correctness on map-in; subsequent writes through one
   *  aliased slot still won't reflect in the other (true write-through would
   *  require a write-hot-path branch), but that pattern is rare in practice. */
  private _switchRam(slot: number, newBank: number): void {
    if (this._slotBank[slot] === newBank) return;
    this._flushSlot(slot);
    let src: Uint8Array = this._ramBanks[newBank];
    for (let s = 0; s < 4; s++) {
      if (s !== slot && this._slotBank[s] === newBank) {
        src = this.slotViews[s];
        break;
      }
    }
    this._loadSlot(slot, src, newBank);
  }

  /** Recompute every slot's contents from current paging state, flushing
   *  live RAM slots back to cold first. Use after changing paging registers
   *  without going through bankSwitch (e.g. after loadROM, special-paging
   *  exit cleanup). Safe to call mid-execution — live writes are preserved. */
  private _resyncAllSlots(): void {
    // A swapped-in dock/EXROM chunk must not be mistaken for RAM and flushed
    // into a bank: hand the HOME bytes back, resync, then swap the chunks in again.
    const mmu = this.timexMmu;
    if (mmu === null) { this._resyncAllSlotsRaw(); return; }
    mmu.release();
    this._resyncAllSlotsRaw();
    mmu.engage();
  }

  private _resyncAllSlotsRaw(): void {
    if (this.specialPaging) {
      const banks = SPECIAL_MODES[(this.port1FFD >> 1) & 3];
      if (!this.externalRomPaged) this._switchRam(0, banks[0]);
      this._switchRam(1, banks[1]);
      this._switchRam(2, banks[2]);
      this._switchRam(3, banks[3]);
    } else {
      if (!this.externalRomPaged) {
        if (this.ramAtZero) {
          this._switchRam(0, 0);
        } else {
          this._flushSlot(0);
          const rom = this.is128K ? this.romPages[this.currentROM] : this.romPages[1];
          this._loadSlot(0, rom, -1);
        }
      }
      this._switchRam(1, 5);
      if (this.is16K) {
        // Slots 2/3 unpopulated — leave flat as 0xFF (open bus). The write
        // gate in io-ports prevents writes from reaching it.
        this._flushSlot(2);
        this._flushSlot(3);
        this.flat.fill(0xFF, 0x8000, 0x10000);
        this._slotBank[2] = -1;
        this._slotBank[3] = -1;
        this._refreshAliases();
      } else {
        this._switchRam(2, 2);
        this._switchRam(3, this.currentBank);
      }
    }
    this._refreshScreenSlots();
    if (this.onSlotsChanged !== null) this.onSlotsChanged();
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────

  reset(): void {
    // Power-on: nothing swapped in. Done first, before the flat array is wiped, so
    // the mapper does not hand stale bytes back over the fresh ones.
    this.timexMmu?.resetState();
    for (const bank of this._ramBanks) bank.fill(0);
    this.flat.fill(0);
    this.port7FFD = 0;
    this.port1FFD = 0;
    this.portEFF7 = 0;
    this.cpuTurbo = false;
    this.pagingLocked = false;
    this.currentBank = 0;
    this.currentROM = 0;
    this.specialPaging = false;
    this.ramAtZero = false;
    this.externalRomPaged = false;
    // Force-reload all slots (mark unmapped so _switchRam's same-bank
    // shortcut doesn't fire on a live region that no longer matches cold).
    this._slotBank.fill(-1);
    this._overlayBuffer = null;
    this._resyncAllSlots();
  }

  /**
   * Load ROM data. 16KB = 48K ROM only. 32KB = 2 pages. 64KB = 4 pages (+2A).
   * Preserves live RAM contents — only slot 0 is rewritten (if it maps ROM).
   */
  loadROM(data: Uint8Array): void {
    const mmu = this.timexMmu;
    // A 2068's ROM image is the 16K HOME ROM followed by the 8K EXROM.
    if (mmu !== null) {
      mmu.release();
      if (mmu.hasExrom && data.length >= BANK_SIZE + CHUNK_SIZE) mmu.exromImage.set(data.subarray(BANK_SIZE, BANK_SIZE + CHUNK_SIZE));
    }
    if (data.length >= 65536 && this.romPages.length === 4) {
      for (let i = 0; i < 4; i++) {
        this.romPages[i].set(data.subarray(i * BANK_SIZE, (i + 1) * BANK_SIZE));
      }
    } else if (data.length >= 2 * BANK_SIZE && this.is128K) {
      this.romPages[0].set(data.subarray(0, BANK_SIZE));
      this.romPages[1].set(data.subarray(BANK_SIZE, 2 * BANK_SIZE));
    } else if (data.length >= BANK_SIZE) {
      this.romPages[1].set(data.subarray(0, BANK_SIZE));
      if (!this.is128K) {
        this.romPages[0].set(data.subarray(0, BANK_SIZE));
      }
    }
    // If slot 0 currently maps ROM, refresh it from the new ROM image.
    // RAM banks in slots 1-3 are untouched.
    if (!this.externalRomPaged && !this.specialPaging && this._slotBank[0] === -1) {
      const rom = this.is128K ? this.romPages[this.currentROM] : this.romPages[1];
      this.flat.set(rom.subarray(0, BANK_SIZE), 0);
    }
    mmu?.engage();
    if (this.onSlotsChanged !== null) this.onSlotsChanged();
  }

  // ── Port writes (O(1) per-slot bank swap) ─────────────────────────────

  /**
   * Handle port 0x7FFD write.
   * @param skipSlot0 Pass true when Multiface/VTX overlay occupies slot 0.
   */
  bankSwitch(val: number, skipSlot0 = false): void {
    if (!this.is128K || this.pagingLocked) return;

    const newBank = this.bankFor7FFD(val);

    const newROM = this.romIndexFor(val, this.port1FFD);

    if (this.specialPaging) {
      // In special paging, 0x7FFD only latches — does not change slots.
      this.port7FFD = val;
      this.currentBank = newBank;
      this.currentROM = newROM;
      if (this.locksPaging(val)) this.pagingLocked = true;
      this._refreshScreenSlots();
      return;
    }
    this._switchRam(3, newBank);
    if (!skipSlot0 && !this.externalRomPaged && !this.ramAtZero && newROM !== this.currentROM) {
      // Slot 0 was ROM (or this method only runs when slot 0 is ROM here);
      // overwrite with new ROM image without flushing (ROM isn't dirtied).
      this.flat.set(this.romPages[newROM].subarray(0, BANK_SIZE), 0);
      this._slotBank[0] = -1;
      this._refreshAliases();
    }

    this.port7FFD = val;
    this.currentBank = newBank;
    this.currentROM = newROM;
    if (this.locksPaging(val)) this.pagingLocked = true;
    this._refreshScreenSlots();
    if (this.onSlotsChanged !== null) this.onSlotsChanged();
  }

  /** RAM page selected at 0xC000 by a 7FFD value, on this machine.
   *  Pentagon 512: D0-D2 | D6<<3 | D7<<3 (pages 0-31). Pentagon 1024 in 1MB mode
   *  (EFF7 bit 2 clear) adds D5 as page bit 5 (pages 0-63); with EFF7 bit 2 set
   *  it behaves as a 128K. */
  bankFor7FFD(val: number): number {
    switch (this.scheme) {
      case 'pentagon512':
        return (val & 0x07) | ((val & 0xC0) >> 3);
      case 'pentagon1024':
        return (this.portEFF7 & 0x04) !== 0
          ? val & 0x07
          : (val & 0x07) | ((val & 0xC0) >> 3) | (val & 0x20);
      case 'scorpion':
        // 1FFD D4 is page bit 3, giving 16 banks (256K).
        return (val & 0x07) | ((this.port1FFD & 0x10) >> 1);
      default:
        return val & 0x07;
    }
  }

  /** Whether a 7FFD write with D5 set locks paging until reset. On the 1024 in
   *  1MB mode D5 is a page bit instead, so it cannot lock. */
  locksPaging(val: number): boolean {
    if ((val & 0x20) === 0) return false;
    return !(this.scheme === 'pentagon1024' && (this.portEFF7 & 0x04) === 0);
  }

  /** Latch a 7FFD value read back from a snapshot: the register, the page it
   *  selects at 0xC000 and the paging lock. Slots are remapped by applyBanking. */
  latch7FFD(val: number): void {
    this.port7FFD = val;
    this.currentBank = this.bankFor7FFD(val);
    this.pagingLocked = this.locksPaging(val);
  }

  /**
   * Handle port 0xEFF7 write (Pentagon 1024). Flipping bit 2 changes how the
   * latched 7FFD value is read, so the page at 0xC000 is re-derived from it;
   * bit 3 maps writable RAM bank 0 over 0x0000 in place of the ROM.
   * @param skipSlot0 Pass true when Multiface/VTX overlay occupies slot 0.
   */
  writeEFF7(val: number, skipSlot0 = false): void {
    this.portEFF7 = val & 0xFF;
    if (this.scheme !== 'pentagon1024') return;
    this.setRamAtZero((val & 0x08) !== 0, skipSlot0);
    if (this.specialPaging) return;
    const bank = this.bankFor7FFD(this.port7FFD);
    if (bank !== this.currentBank) {
      this._switchRam(3, bank);
      this.currentBank = bank;
      this._refreshScreenSlots();
      if (this.onSlotsChanged !== null) this.onSlotsChanged();
    }
  }

  /** Map writable RAM bank 0 over 0x0000 (true) or the current ROM page back in
   *  (false). Shared by the Scorpion's 1FFD D0 and the 1024's EFF7 bit 3. */
  private setRamAtZero(on: boolean, skipSlot0: boolean): void {
    const was = this.ramAtZero;
    this.ramAtZero = on;
    if (on === was || skipSlot0 || this.externalRomPaged) return;
    if (on) {
      this._switchRam(0, 0);
    } else {
      this._flushSlot(0);
      this.flat.set(this.romPages[this.currentROM].subarray(0, BANK_SIZE), 0);
      this._slotBank[0] = -1;
      this._refreshAliases();
    }
    if (this.onSlotsChanged !== null) this.onSlotsChanged();
  }

  /**
   * Handle port 0x1FFD write.
   * @param skipSlot0 Pass true when Multiface/VTX overlay occupies slot 0.
   */
  bankSwitch1FFD(val: number, skipSlot0 = false): void {
    if (!this.is128K || this.pagingLocked) return;

    if (this.scheme === 'scorpion') { this.bankSwitchScorpion1FFD(val, skipSlot0); return; }

    this.port1FFD = val;
    const wasSpecial = this.specialPaging;
    this.specialPaging = (val & 1) !== 0;
    if (this.romPages.length === 4) {
      this.currentROM = (((val >> 2) & 1) << 1) | ((this.port7FFD >> 4) & 1);
    }

    if (this.specialPaging) {
      const banks = SPECIAL_MODES[(val >> 1) & 3];
      if (!skipSlot0 && !this.externalRomPaged) this._switchRam(0, banks[0]);
      this._switchRam(1, banks[1]);
      this._switchRam(2, banks[2]);
      this._switchRam(3, banks[3]);
    } else {
      // Exiting special paging (or staying in normal paging with ROM change).
      // Slot 0 reverts to ROM; slots 1/2/3 to bank 5/2/currentBank.
      if (!skipSlot0 && !this.externalRomPaged) {
        if (wasSpecial) this._flushSlot(0);  // slot 0 held a RAM bank
        this.flat.set(this.romPages[this.currentROM].subarray(0, BANK_SIZE), 0);
        this._slotBank[0] = -1;
        this._refreshAliases();
      }
      this._switchRam(1, 5);
      this._switchRam(2, 2);
      this._switchRam(3, this.currentBank);
    }
    if (this.onSlotsChanged !== null) this.onSlotsChanged();
  }

  /**
   * Scorpion port 1FFD: D0 maps RAM bank 0 over 0x0000-0x3FFF (and makes it
   * writable), D1 selects the service ROM (page 2), D4 is bit 3 of the RAM page
   * at 0xC000. 7FFD D4 chooses between the 128K menu and 48K BASIC ROMs.
   */
  private bankSwitchScorpion1FFD(val: number, skipSlot0: boolean): void {
    this.port1FFD = val;
    const wasRam0 = this.ramAtZero;
    this.ramAtZero = (val & 0x01) !== 0;
    this.currentROM = this.romIndexFor(this.port7FFD, val);
    if (!skipSlot0 && !this.externalRomPaged) {
      if (this.ramAtZero) {
        this._switchRam(0, 0);
      } else {
        if (wasRam0) this._flushSlot(0);
        this.flat.set(this.romPages[this.currentROM].subarray(0, BANK_SIZE), 0);
        this._slotBank[0] = -1;
        this._refreshAliases();
      }
    }
    const bank = this.bankFor7FFD(this.port7FFD);
    this._switchRam(3, bank);
    this.currentBank = bank;
    this._refreshScreenSlots();
    if (this.onSlotsChanged !== null) this.onSlotsChanged();
  }

  // ── Bulk operations (snapshots, reset, ROM load) ──────────────────────

  /**
   * Apply current paging state to slot mappings.
   *
   * Used by snapshot loaders after populating banks via setBankFromSnapshot
   * (which keeps live and cold in sync for already-mapped banks), and by
   * any caller that has changed paging registers (port7FFD, port1FFD,
   * specialPaging, currentROM, currentBank) directly.
   *
   * Live writes to flat are preserved: _switchRam flushes the old bank
   * back to cold before loading the new one. For banks that don't need
   * to change (same bank in same slot), it's a no-op.
   */
  applyBanking(): void {
    this._resyncAllSlots();
  }

  /**
   * Force-page the 48K-compatible ROM and lock paging — hardware
   * 7FFD=0x30 (ROM select + lock bit) plus, on 4-ROM machines, 1FFD bit 2
   * (see isBasicRomActive: the 48K ROM is always the last romPages entry).
   *
   * Used when a 48K-format snapshot is applied to a 128K-class machine.
   * reset() leaves ROM 0 (the 128K editor/menu ROM) paged in and paging
   * unlocked; that ROM's 0x0038 interrupt vector jumps through a RAM stub
   * the snapshot never populated, so if the snapshot's IFF1 is set the
   * machine crashes on the very first interrupt.
   */
  selectSnapshot48KRom(): void {
    if (!this.is128K) return;
    this.currentROM = this.basicRomPage;
    this.port7FFD = (this.port7FFD & ~0x30) | 0x10 | 0x20;
    if (this.scheme === 'scorpion') this.port1FFD &= ~0x02;   // 1FFD D1 clear: 48K BASIC, not the service ROM
    else if (this.romPages.length === 4) this.port1FFD |= 0x04;
    this.pagingLocked = true;
    this.applyBanking();
  }

  /**
   * Map a 128K/+2 snapshot's ROM select onto a 4-ROM (+2A/+3) machine.
   *
   * The 128K/+2 has no 0x1FFD: 7FFD bit 4 alone picks the editor ROM (0) or
   * the 48K BASIC ROM (1). On the +2A/+3 the ROM page is 1FFD bit 2 (high) :
   * 7FFD bit 4 (low), so with 1FFD = 0 bit 4 would page ROM 1 (the +3 syntax
   * ROM) where the snapshot expects 48K BASIC. Mirror 7FFD bit 4 into 1FFD
   * bit 2 so bit 4 = 1 pages ROM 3 (48K BASIC) and bit 4 = 0 pages ROM 0 (the
   * editor). Call after port7FFD is set. No-op on 2-ROM machines.
   */
  selectSnapshot128KRom(): void {
    if (!this.hasPlus2ARoms) return;
    const bit4 = (this.port7FFD >> 4) & 1;
    this.port1FFD = bit4 << 2;
    this.specialPaging = false;
    this.currentROM = bit4 ? 3 : 0;
    this.applyBanking();
  }

  /**
   * Return every RAM bank (8, or 32/64 on the Pentagon 512/1024) for serialisation. Returns live views (subarrays
   * of flat for mapped banks; cold storage otherwise) so post-call writes
   * through getRamBank reflect in the returned references.
   */
  flushBanks(): readonly Uint8Array[] {
    const result: Uint8Array[] = [];
    for (let n = 0; n < this._ramBanks.length; n++) result.push(this.getRamBank(n));
    return result;
  }

  /**
   * Build a 64KB snapshot of the current paged address space.
   * Use for debug/display tools that need a plain Uint8Array view.
   * Not for CPU execution — use readByte/writeByte for that.
   */
  snapshot(): Uint8Array {
    return new Uint8Array(this.flat);
  }

  // ── Public bank accessors ─────────────────────────────────────────────

  /**
   * Write 16KB of snapshot data into a RAM bank.
   *
   * Writes to both cold storage and (if the bank is currently mapped) the
   * live flat memory, so the data is consistent regardless of whether
   * applyBanking is called next. Snapshot loaders typically call this for
   * every bank, then apply paging state, then call applyBanking() — which
   * just remaps slots; live and cold are already in sync.
   */
  setBankFromSnapshot(n: number, data: Uint8Array): void {
    const slice = data.subarray(0, BANK_SIZE);
    this._ramBanks[n].set(slice);
    // Write to every slot that maps this bank — handles aliasing correctly
    // (e.g. currentBank=5 puts bank 5 in slot 1 and slot 3, both regions
    // need to reflect the new data).
    const mmu = this.timexMmu;
    for (let s = 0; s < 4; s++) {
      if (this._slotBank[s] !== n) continue;
      if (mmu === null || (mmu.engagedMask >> (s * 2) & 3) === 0) {
        this.flat.set(slice, s << 14);
        continue;
      }
      // A swapped-in chunk shows the dock or EXROM: the bank's bytes go behind it.
      for (let half = 0; half < 2; half++) {
        const chunk = s * 2 + half;
        const part = slice.subarray(half * CHUNK_SIZE, (half + 1) * CHUNK_SIZE);
        if (mmu.isEngaged(chunk)) mmu.shadowChunk(chunk).set(part);
        else this.flat.set(part, chunk * CHUNK_SIZE);
      }
    }
  }

  /**
   * Return a RAM bank by index. If the bank is currently mapped into a slot,
   * returns a live view (subarray of flat) so writes propagate immediately.
   * Otherwise returns the cold storage (last written when the bank was last
   * unmapped, kept in sync by bankSwitch).
   */
  getRamBank(n: number): Uint8Array {
    for (let s = 0; s < 4; s++) {
      if (this._slotBank[s] === n) {
        if (this.timexMmu !== null && (this.timexMmu.engagedMask >> (s * 2) & 3) !== 0) return this._homeBank(n, s);
        return this.slotViews[s];
      }
    }
    return this._ramBanks[n];
  }

  /** RAM bank `n` as it is behind a dock/EXROM chunk swapped over part of `slot`: the
   *  live bytes where HOME shows, the chunk's displaced bytes where it does not. A
   *  copy (the cold store), so it is current only until the next write to RAM. */
  private _homeBank(n: number, slot: number): Uint8Array {
    const mmu = this.timexMmu!;
    const bank = this._ramBanks[n];
    bank.set(this.slotViews[slot]);
    for (let half = 0; half < 2; half++) {
      const chunk = slot * 2 + half;
      if (mmu.isEngaged(chunk)) bank.set(mmu.shadowChunk(chunk), half * CHUNK_SIZE);
    }
    return bank;
  }

  /** 16K RAM banks fitted: eight on every Sinclair model (a 48K machine simply
   *  never pages the ones its ULA cannot see), 32/64 on the Pentagon 512/1024. */
  get ramBankCount(): number { return this._ramBanks.length; }

  /**
   * Load raw 48K RAM (49152 bytes) into banks 5, 2, 0 and update slots.
   * Used by snapshot loaders.
   */
  load48KRAM(data: Uint8Array): void {
    this.setBankFromSnapshot(5, data.subarray(0, BANK_SIZE));               // 0x4000-0x7FFF
    this.setBankFromSnapshot(2, data.subarray(BANK_SIZE, 2 * BANK_SIZE));   // 0x8000-0xBFFF
    this.setBankFromSnapshot(0, data.subarray(2 * BANK_SIZE, 3 * BANK_SIZE)); // 0xC000-0xFFFF
    this.currentBank = 0;
    this._resyncAllSlots();
  }

  // ── Paging state helpers ──────────────────────────────────────────────

  /** RAM bank index at slot 0, or -1 when slot 0 holds ROM/overlay. */
  get slot0Bank(): number {
    return this._slotBank[0];
  }

  /** Return the RAM bank index actually paged at the given address.
   *  -1 means ROM or external overlay. */
  bankAt(addr: number): number {
    return this._slotBank[addr >>> 14];
  }
}
