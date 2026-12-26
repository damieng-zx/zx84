/**
 * Nc100Memory — the NC100's four 16K windows onto ROM, RAM and a memory card.
 *
 * Each window has a paging port (10h-13h). Bits 7-6 say what it shows — 00 ROM,
 * 01 internal RAM, 10 card RAM, 11 undefined — and bits 5-0 are address lines
 * A19-A14, the 16K page within that. The 256K ROM is sixteen pages and the 64K
 * RAM four; a page number past the end wraps, since the high address lines are
 * simply not connected. A card is up to 1MB and wraps the same way at its own
 * size. All four ports reset to 00h, so every window starts on ROM page 0.
 *
 * Reads from an undefined window, or a card slot with no card, find nothing
 * driving the bus and return FFh; writes to ROM, to a write-protected card and
 * to nothing are dropped.
 *
 * The LCD reads internal RAM directly by physical address, independent of what
 * the CPU has paged in, so `ram` is public for the video.
 */

import {
  NC100_CARD_MAX, NC100_PAGE_SIZE, NC100_RAM_SIZE, NC100_ROM_SIZE, NC100_SLOTS,
  SRC_CARD, SRC_RAM, SRC_ROM,
} from './constants.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

const PAGE = NC100_PAGE_SIZE;
const ROM_PAGES = NC100_ROM_SIZE / PAGE;
const RAM_PAGES = NC100_RAM_SIZE / PAGE;

export class Nc100Memory {
  readonly rom = new Uint8Array(NC100_ROM_SIZE).fill(0xff);
  readonly ram = new Uint8Array(NC100_RAM_SIZE);
  /** The memory card's SRAM, or null with the slot empty. */
  card: Uint8Array | null = null;
  cardWriteProtected = false;

  private readonly openBus = new Uint8Array(PAGE).fill(0xff);

  /** The paging ports as last written. */
  readonly ports = new Uint8Array(NC100_SLOTS);

  private readonly rd: Uint8Array[] = [];
  private readonly rdBase = new Int32Array(NC100_SLOTS);
  private readonly wr: (Uint8Array | null)[] = [];
  private readonly wrBase = new Int32Array(NC100_SLOTS);
  private readonly labels: string[] = [];

  constructor() {
    for (let s = 0; s < NC100_SLOTS; s++) {
      this.rd.push(this.openBus);
      this.wr.push(null);
      this.labels.push('');
    }
    this.resetPaging();
  }

  /** Install the system ROM. A part of 16K or more that divides 256K (the
   *  NC150's 128K) is repeated to fill the socket, as its unconnected high
   *  address lines would; anything else, such as a tiny replacement ROM, sits at
   *  the bottom with the rest of the socket reading FFh. */
  loadRom(data: Uint8Array): void {
    this.rom.fill(0xff);
    const repeats = data.length >= NC100_PAGE_SIZE && NC100_ROM_SIZE % data.length === 0;
    if (repeats) {
      for (let at = 0; at < NC100_ROM_SIZE; at += data.length) this.rom.set(data, at);
    } else {
      this.rom.set(data.subarray(0, NC100_ROM_SIZE));
    }
    this.applyAll();
  }

  /** Fit a memory card (any whole number of 16K pages up to 1MB), or remove it. */
  setCard(data: Uint8Array | null, writeProtected = false): void {
    if (data !== null && (data.length < PAGE || data.length > NC100_CARD_MAX)) {
      throw new RangeError(`A memory card is 16K to 1MB, not ${data.length} bytes`);
    }
    this.card = data === null ? null : data.subarray(0, data.length - (data.length % PAGE));
    this.cardWriteProtected = writeProtected;
    this.applyAll();
  }

  // ── Paging ─────────────────────────────────────────────────────────────

  /** Reset: every window on ROM page 0. RAM is battery-backed and keeps its contents. */
  resetPaging(): void {
    this.ports.fill(0);
    this.applyAll();
  }

  /** Write paging port `slot` (0-3). */
  setPort(slot: number, value: number): void {
    this.ports[slot] = value & 0xff;
    this.apply(slot);
  }

  readPort(slot: number): number { return this.ports[slot]; }

  private applyAll(): void {
    for (let s = 0; s < NC100_SLOTS; s++) this.apply(s);
  }

  private apply(slot: number): void {
    const value = this.ports[slot];
    const source = value >> 6;
    const page = value & 0x3f;
    switch (source) {
      case SRC_ROM:
        this.rd[slot] = this.rom;
        this.rdBase[slot] = (page % ROM_PAGES) * PAGE;
        this.wr[slot] = null;
        this.labels[slot] = `ROM page ${page % ROM_PAGES}`;
        return;
      case SRC_RAM:
        this.rd[slot] = this.ram;
        this.rdBase[slot] = (page % RAM_PAGES) * PAGE;
        this.wr[slot] = this.ram;
        this.wrBase[slot] = this.rdBase[slot];
        this.labels[slot] = `RAM page ${page % RAM_PAGES}`;
        return;
      case SRC_CARD: {
        const card = this.card;
        if (card === null) break;
        const at = (page % (card.length / PAGE)) * PAGE;
        this.rd[slot] = card;
        this.rdBase[slot] = at;
        this.wr[slot] = this.cardWriteProtected ? null : card;
        this.wrBase[slot] = at;
        this.labels[slot] = `Card page ${page % (card.length / PAGE)}`;
        return;
      }
      default:
    }
    this.rd[slot] = this.openBus;
    this.rdBase[slot] = 0;
    this.wr[slot] = null;
    this.labels[slot] = 'Nothing';
  }

  // ── CPU access ─────────────────────────────────────────────────────────

  readByte(addr: number): number {
    const a = addr & 0xffff;
    const slot = a >> 14;
    return this.rd[slot][this.rdBase[slot] + (a & 0x3fff)];
  }

  writeByte(addr: number, value: number): void {
    const a = addr & 0xffff;
    const slot = a >> 14;
    const buf = this.wr[slot];
    if (buf !== null) buf[this.wrBase[slot] + (a & 0x3fff)] = value & 0xff;
  }

  // ── Introspection ──────────────────────────────────────────────────────

  /** What each 16K window shows, low window first, for the Memory pane. */
  get slotLabels(): readonly string[] { return this.labels; }

  // ── IMachineMemory ─────────────────────────────────────────────────────

  readBlock(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.readByte(addr + i);
    return out;
  }

  /** The 64K the CPU can currently see, flattened. */
  snapshot(): Uint8Array { return this.readBlock(0, 0x10000); }

  /** A live 16K view of internal RAM (the card is not an addressable bank here). */
  getRamBank(n: number): Uint8Array {
    const bank = Math.min(Math.max(n, 0), RAM_PAGES - 1);
    return this.ram.subarray(bank * PAGE, (bank + 1) * PAGE);
  }

  get ramBankCount(): number { return RAM_PAGES; }

  /** A copy of internal RAM, for the raw `.bin` save. */
  ramSnapshot(): Uint8Array { return this.ram.slice(); }

  /** Reset the paging; RAM stays (see {@link resetPaging}). */
  reset(): void { this.resetPaging(); }

  // ── Snapshot state ─────────────────────────────────────────────────────

  /** Internal RAM, the four paging ports and the card (not the ROM). */
  saveState(w: StateWriter): void {
    w.raw(this.ram);
    w.raw(this.ports);
    w.bool(this.card !== null);
    if (this.card) { w.bool(this.cardWriteProtected); w.bytes(this.card); }
  }

  loadState(r: StateReader): void {
    r.rawInto(this.ram);
    r.rawInto(this.ports);
    if (r.bool()) {
      const wp = r.bool();
      this.card = r.bytes(NC100_CARD_MAX);
      this.cardWriteProtected = wp;
    } else {
      this.card = null;
      this.cardWriteProtected = false;
    }
    this.applyAll();
  }
}
