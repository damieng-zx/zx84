/**
 * The Tube ULA: the chip that joins a BBC (the host) to a second processor (the
 * parasite).
 *
 * Each side sees eight addresses, four registers of a status byte and a data
 * byte. What one side writes to a data byte the other reads, and nothing keeps
 * the two in step. (A board may hold its own CPU while both are at the chip: see
 * `tube-board.ts`.)
 *
 *   A2-A0  0  R1 status (the host writes the control flags here)
 *          1  R1 data    host to parasite 1 byte,  parasite to host 24
 *        2,3  R2         1 byte each way
 *        4,5  R3         2 bytes each way, which can work as pairs
 *        6,7  R4         1 byte each way
 *
 * Sources: Acorn Application Note 004 for the flags, resets and interrupts; it
 * gives R1 as 10 bytes in one place and 24 in another, and the Z80 Second
 * Processor Service Manual says 24. What a write to a full register does is from
 * tests others made on Ferranti chips
 * (https://stardot.org.uk/forums/viewtopic.php?t=28080).
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

/** Control flags, as the host writes them and both sides read them (not T). */
export const TUBE_Q = 0x01;   // R4 raises the host's IRQ
export const TUBE_I = 0x02;   // R1 raises the parasite's IRQ
export const TUBE_J = 0x04;   // R4 raises the parasite's IRQ
export const TUBE_M = 0x08;   // R3 raises the parasite's NMI
export const TUBE_V = 0x10;   // R3 works in pairs of bytes
export const TUBE_P = 0x20;   // holds the parasite in reset
export const TUBE_T = 0x40;   // empties the registers as it is set
const SET = 0x80;
const READABLE = 0x3F;

/** Status bits, the same in every register. */
const AVAILABLE = 0x80;
const NOT_FULL = 0x40;
/** Bits 0-5 of the status of R2, R3 and R4. */
const UNUSED = 0x3F;

const R1_DEPTH = 24;

/** One direction of R3: two bytes deep whatever V says, which only changes when
 *  the status bits move. */
class PairFifo {
  count = 0;
  first = 0;
  second = 0;
  /** Two bytes have been in since it was last empty: pairs are "available" from
   *  the second byte in until the second byte out. */
  whole = false;

  clear(): void { this.count = 0; this.whole = false; }

  /** A write to a full one is ignored. */
  write(value: number): void {
    if (this.count === 2) return;
    if (this.count === 0) this.first = value; else this.second = value;
    if (++this.count === 2) this.whole = true;
  }

  read(): number {
    const value = this.first;
    if (this.count > 0) {
      this.first = this.second;
      if (--this.count === 0) this.whole = false;
    }
    return value;
  }

  available(pairs: boolean): boolean { return pairs ? this.whole : this.count > 0; }
  notFull(pairs: boolean): boolean { return pairs ? !this.whole : this.count === 0; }

  saveState(w: StateSink): void { w.u8(this.count); w.u8(this.first); w.u8(this.second); w.bool(this.whole); }
  loadState(r: StateSource): void {
    this.count = Math.min(r.u8(), 2); this.first = r.u8(); this.second = r.u8(); this.whole = r.bool();
  }
}

/** A one-byte register: a write to a full one replaces the byte. */
class Latch {
  full = false;
  value = 0;

  write(value: number): void { this.value = value; this.full = true; }
  read(): number { this.full = false; return this.value; }

  saveState(w: StateSink): void { w.bool(this.full); w.u8(this.value); }
  loadState(r: StateSource): void { this.full = r.bool(); this.value = r.u8(); }
}

export class TubeUla {
  /** Q, I, J, M, V, P and T. */
  flags = 0;

  private readonly toParasite1 = new Latch();
  private readonly toParasite2 = new Latch();
  private readonly toParasite3 = new PairFifo();
  private readonly toParasite4 = new Latch();
  private readonly toHost1 = new Uint8Array(R1_DEPTH);
  private toHost1Head = 0;
  private toHost1Count = 0;
  private readonly toHost2 = new Latch();
  private readonly toHost3 = new PairFifo();
  private readonly toHost4 = new Latch();

  /** The interrupt lines to the parasite, true while asserted. */
  irq = false;
  nmi = false;

  /** The parasite's IRQ line has changed. */
  onIrq: (asserted: boolean) => void = () => {};
  /** The parasite's NMI line has just been asserted. */
  onNmi: () => void = () => {};
  /** P has been set or cleared. */
  onParasiteReset: (held: boolean) => void = () => {};

  constructor() { this.reset(); }

  /** The line to the host's IRQ. The link that would carry it is open on Acorn's
   *  boxes, so nothing in the BBC listens. */
  get hostIrq(): boolean { return (this.flags & TUBE_Q) !== 0 && this.toHost4.full; }
  get parasiteHeld(): boolean { return (this.flags & TUBE_P) !== 0; }

  /** The host's reset line: power-on and BREAK. The board resets its own CPU. */
  reset(): void {
    this.flags = 0;
    this.empty();
    this.updateLines();
  }

  /** Empty every register, but for one meaningless byte in R3 towards the host:
   *  without it the parasite would have an NMI as soon as M was set. */
  private empty(): void {
    this.toParasite1.full = this.toParasite2.full = this.toParasite4.full = false;
    this.toHost2.full = this.toHost4.full = false;
    this.toHost1Head = this.toHost1Count = 0;
    this.toParasite3.clear();
    this.toHost3.clear();
    this.toHost3.write(0);
  }

  // ── The host's side ──────────────────────────────────────────────────────

  hostRead(reg: number): number {
    const pairs = (this.flags & TUBE_V) !== 0;
    switch (reg & 7) {
      case 0: return status(this.toHost1Count > 0, !this.toParasite1.full, this.flags & READABLE);
      case 1: return this.takeToHost1();
      case 2: return status(this.toHost2.full, !this.toParasite2.full, UNUSED);
      case 3: return this.toHost2.read();
      case 4: return status(this.toHost3.available(pairs), this.toParasite3.notFull(pairs), UNUSED);
      case 5: {
        const value = this.toHost3.read();
        this.updateLines();
        return value;
      }
      case 6: return status(this.toHost4.full, !this.toParasite4.full, UNUSED);
      default: return this.toHost4.read();
    }
  }

  hostWrite(reg: number, value: number): void {
    switch (reg & 7) {
      case 0: this.writeFlags(value); return;
      case 1: this.toParasite1.write(value); break;
      case 3: this.toParasite2.write(value); return;
      case 5: this.toParasite3.write(value); break;
      case 7: this.toParasite4.write(value); break;
      default: return;                               // the other status bytes
    }
    this.updateLines();
  }

  /** Bit 7 says whether the flags named by the other bits are set or cleared. */
  private writeFlags(value: number): void {
    const before = this.flags;
    const named = value & 0x7F;
    if ((value & SET) !== 0) this.flags |= named; else this.flags &= ~named;
    // T works as it is set, and has to be cleared before it will work again.
    if ((this.flags & ~before & TUBE_T) !== 0) this.empty();
    this.updateLines();
    if (((before ^ this.flags) & TUBE_P) !== 0) this.onParasiteReset((this.flags & TUBE_P) !== 0);
  }

  // ── The parasite's side ──────────────────────────────────────────────────

  parasiteRead(reg: number): number {
    const pairs = (this.flags & TUBE_V) !== 0;
    let value: number;
    switch (reg & 7) {
      case 0: return status(this.toParasite1.full, this.toHost1Count < R1_DEPTH, this.flags & READABLE);
      case 1: value = this.toParasite1.read(); break;
      case 2: return status(this.toParasite2.full, !this.toHost2.full, UNUSED);
      case 3: return this.toParasite2.read();
      // Not "data available": this is the NMI's condition, whatever M says.
      case 4: return status(this.r3NeedsService(pairs), this.toHost3.notFull(pairs), UNUSED);
      case 5: value = this.toParasite3.read(); break;
      case 6: return status(this.toParasite4.full, !this.toHost4.full, UNUSED);
      default: value = this.toParasite4.read(); break;
    }
    this.updateLines();
    return value;
  }

  parasiteWrite(reg: number, value: number): void {
    switch (reg & 7) {
      case 1:
        if (this.toHost1Count < R1_DEPTH) {
          this.toHost1[(this.toHost1Head + this.toHost1Count++) % R1_DEPTH] = value;
        }
        return;
      case 3: this.toHost2.write(value); return;
      case 5: this.toHost3.write(value); this.updateLines(); return;
      case 7: this.toHost4.write(value); return;
      default: return;                               // the status bytes
    }
  }

  private takeToHost1(): number {
    const value = this.toHost1[this.toHost1Head];
    if (this.toHost1Count > 0) {
      this.toHost1Head = (this.toHost1Head + 1) % R1_DEPTH;
      this.toHost1Count--;
    }
    return value;
  }

  // ── Interrupts ───────────────────────────────────────────────────────────

  /** R3 has data for the parasite, or nothing for the host. One byte is enough
   *  to end the second, even in pairs: Acorn's boot ROM quiets the NMI that way. */
  private r3NeedsService(pairs: boolean): boolean {
    return this.toParasite3.available(pairs) || this.toHost3.count === 0;
  }

  private irqWanted(): boolean {
    const { flags } = this;
    return ((flags & TUBE_I) !== 0 && this.toParasite1.full) || ((flags & TUBE_J) !== 0 && this.toParasite4.full);
  }
  private nmiWanted(): boolean {
    const { flags } = this;
    return (flags & TUBE_M) !== 0 && this.r3NeedsService((flags & TUBE_V) !== 0);
  }

  private updateLines(): void {
    const irq = this.irqWanted();
    if (irq !== this.irq) {
      this.irq = irq;
      this.onIrq(irq);
    }
    const nmi = this.nmiWanted();
    if (nmi !== this.nmi) {
      this.nmi = nmi;
      if (nmi) this.onNmi();
    }
  }

  // ── Debugging and snapshots ──────────────────────────────────────────────

  /** What is waiting in each register, read without taking it. */
  waiting(): { toParasite: number[]; toHost: number[] } {
    const one = (latch: Latch): number => (latch.full ? 1 : 0);
    return {
      toParasite: [one(this.toParasite1), one(this.toParasite2), this.toParasite3.count, one(this.toParasite4)],
      toHost: [this.toHost1Count, one(this.toHost2), this.toHost3.count, one(this.toHost4)],
    };
  }

  saveState(w: StateSink): void {
    w.u8(this.flags);
    this.toParasite1.saveState(w); this.toParasite2.saveState(w); this.toParasite4.saveState(w);
    this.toHost2.saveState(w); this.toHost4.saveState(w);
    this.toParasite3.saveState(w); this.toHost3.saveState(w);
    w.raw(this.toHost1); w.u8(this.toHost1Head); w.u8(this.toHost1Count);
  }

  /** Restore what `saveState` wrote. The lines follow from it, but no handler is
   *  called: the CPU's own state says what it has seen of them. */
  loadState(r: StateSource): void {
    this.flags = r.u8() & 0x7F;
    this.toParasite1.loadState(r); this.toParasite2.loadState(r); this.toParasite4.loadState(r);
    this.toHost2.loadState(r); this.toHost4.loadState(r);
    this.toParasite3.loadState(r); this.toHost3.loadState(r);
    r.rawInto(this.toHost1);
    this.toHost1Head = r.u8() % R1_DEPTH;
    this.toHost1Count = Math.min(r.u8(), R1_DEPTH);
    this.irq = this.irqWanted();
    this.nmi = this.nmiWanted();
  }
}

function status(available: boolean, notFull: boolean, low: number): number {
  return (available ? AVAILABLE : 0) | (notFull ? NOT_FULL : 0) | low;
}
