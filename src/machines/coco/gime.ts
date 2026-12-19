/**
 * The CoCo 3's GIME (Graphics Interrupt Memory Enhancer), custom silicon only
 * the Color Computer 3 has: its MMU, ROM map, interrupt controller, timer and
 * video registers. The registers and how they behave are set out in
 * docs/plans/coco.md (section 1, "CoCo 3 (GIME)"); this file holds their
 * state and the rules that need no other chip. The memory decode that uses the
 * MMU is coco3-memory.ts, the picture coco3-video.ts.
 *
 *   $FF90 INIT0   COCO, MMUEN, IEN, FEN, MC3, MC2, MC1-MC0
 *   $FF91 INIT1   memory type, TINS (timer clock), TR (MMU task)
 *   $FF92 IRQENR  / $FF93 FIRQENR: TMR HBORD VBORD EI2 EI1 EI0
 *   $FF94-$FF95   the 12-bit timer
 *   $FF98 VMODE   $FF99 VRES   $FF9A border   $FF9B (bank, unused)
 *   $FF9C VSC     $FF9D-$FF9E vertical offset   $FF9F horizontal offset
 *   $FFA0-$FFAF   MMU, task 0 then task 1
 *   $FFB0-$FFBF   palette
 *
 * Interrupts: a source raises its bit in the IRQ set when IRQENR enables it
 * and in the FIRQ set when FIRQENR does. Reading $FF92 or $FF93 returns that
 * set and clears it; writing an enable register drops the pending bits it no
 * longer enables. The GIME drives the CPU's IRQ while INIT0's IEN is set and
 * its IRQ set is not empty, and FIRQ likewise with FEN.
 *
 * The timer counts down from its 12-bit reload value, once a line (TINS clear)
 * or once every 4 master ticks (TINS set, 279.365 ns). Writing $FF94 reloads
 * and restarts it; writing $FF95 only stores the low byte. It reaches zero
 * after `reload + 1` counts (the 1987 GIME; the 1986 part takes `reload + 2`),
 * raises TMR, flips the text blink and reloads. A reload of 0 stops it.
 * The machine runs it: once a line `lineTick()`, and in the fast clock it
 * asks `timerDueAt` when the next zero comes.
 *
 * UNVERIFIED: the 1987 count (n + 1) is taken for every board; the 1986 GIME
 * of the earliest machines counts n + 2.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

/** The interrupt sources' bits in IRQENR, FIRQENR and the pending sets. */
export const GIME_TMR = 0x20;
export const GIME_HBORD = 0x10;
export const GIME_VBORD = 0x08;
export const GIME_EI2 = 0x04;
export const GIME_EI1 = 0x02;
export const GIME_EI0 = 0x01;

/** INIT0's bits. */
export const INIT0_COCO = 0x80;
export const INIT0_MMUEN = 0x40;
export const INIT0_IEN = 0x20;
export const INIT0_FEN = 0x10;
export const INIT0_MC3 = 0x08;

/** Master-clock ticks per count of the fast timer clock. */
export const GIME_FAST_TIMER_TICKS = 4;

export class Gime {
  init0 = 0;
  init1 = 0;
  irqEnable = 0;
  firqEnable = 0;
  /** The interrupts that came in and have not been read back. */
  irqPending = 0;
  firqPending = 0;
  /** The 12-bit reload value ($FF94 bits 3-0, $FF95). */
  timerReload = 0;
  /** Counts left until the timer next reaches zero (0: stopped). */
  timerCount = 0;
  /** The text blink phase: blinking characters are hidden while it is set. */
  blink = false;
  vmode = 0;
  vres = 0;
  border = 0;
  vbank = 0;
  vscroll = 0;
  vofsHi = 0;
  vofsLo = 0;
  hofs = 0;
  /** The sixteen MMU registers: task 0's slots 0-7, then task 1's. Only the
   *  low six bits are stored. */
  readonly mmu = new Uint8Array(16);
  /** The sixteen 6-bit palette registers. */
  readonly palette = new Uint8Array(16);
  /** Set when a palette or border write may have changed the colours. */
  coloursDirty = true;

  /** Called after any write that moves the memory map (INIT0, INIT1, MMU). */
  onMapChange: () => void = () => {};

  reset(): void {
    this.init0 = 0; this.init1 = 0;
    this.irqEnable = 0; this.firqEnable = 0;
    this.irqPending = 0; this.firqPending = 0;
    this.timerReload = 0; this.timerCount = 0; this.blink = false;
    this.vmode = 0; this.vres = 0; this.border = 0; this.vbank = 0;
    this.vscroll = 0; this.vofsHi = 0; this.vofsLo = 0; this.hofs = 0;
    // Power-on MMU contents: each task maps the top 64K, blocks $38-$3F.
    for (let i = 0; i < 16; i++) this.mmu[i] = 0x38 + (i & 7);
    this.coloursDirty = true;
    this.onMapChange();
  }

  // ── Fields ────────────────────────────────────────────────────────────

  /** CoCo 1/2 compatible video (INIT0 bit 7). */
  get cocoMode(): boolean { return (this.init0 & INIT0_COCO) !== 0; }
  get mmuEnabled(): boolean { return (this.init0 & INIT0_MMUEN) !== 0; }
  /** The constant page: $FE00-$FEFF is RAM $7FE00-$7FEFF whatever the MMU says. */
  get constantPage(): boolean { return (this.init0 & INIT0_MC3) !== 0; }
  /** INIT0 bits 1-0, the ROM map. */
  get romMap(): number { return this.init0 & 3; }
  /** The MMU task the CPU sees (INIT1 bit 0). */
  get task(): number { return this.init1 & 1; }
  /** The timer counts the 279 ns clock rather than lines (INIT1 bit 5). */
  get fastTimer(): boolean { return (this.init1 & 0x20) !== 0; }

  /** The block (0-63) CPU slot `slot` (0-7) maps to now. With the MMU off
   *  slot n is block $38 + n. */
  blockFor(slot: number): number {
    return this.mmuEnabled ? this.mmu[(this.init1 & 1) * 8 + slot] : 0x38 + slot;
  }

  /** The GIME's IRQ and FIRQ outputs. */
  get irq(): boolean { return (this.init0 & INIT0_IEN) !== 0 && this.irqPending !== 0; }
  get firq(): boolean { return (this.init0 & INIT0_FEN) !== 0 && this.firqPending !== 0; }

  /** A source came in: latch it in each set that enables it. */
  raise(bit: number): void {
    if ((this.irqEnable & bit) !== 0) this.irqPending |= bit;
    if ((this.firqEnable & bit) !== 0) this.firqPending |= bit;
  }

  // ── Registers ($FF90-$FFBF) ───────────────────────────────────────────

  /** A CPU read. $FF92 and $FF93 hand back their pending set and clear it;
   *  the write-only registers read $FF. MMU and palette reads return the
   *  stored six bits (the top two float on a real board). */
  read(addr: number): number {
    const a = addr & 0xFFFF;
    if (a === 0xFF92) { const v = this.irqPending; this.irqPending = 0; return v; }
    if (a === 0xFF93) { const v = this.firqPending; this.firqPending = 0; return v; }
    return this.peek(a);
  }

  /** A read without side effects (the debugger's). */
  peek(addr: number): number {
    const a = addr & 0xFFFF;
    if (a >= 0xFFA0 && a < 0xFFB0) return this.mmu[a - 0xFFA0];
    if (a >= 0xFFB0 && a < 0xFFC0) return this.palette[a - 0xFFB0];
    if (a === 0xFF92) return this.irqPending;
    if (a === 0xFF93) return this.firqPending;
    return 0xFF;
  }

  write(addr: number, value: number): void {
    const a = addr & 0xFFFF;
    const v = value & 0xFF;
    if (a >= 0xFFA0 && a < 0xFFB0) {
      this.mmu[a - 0xFFA0] = v & 0x3F;
      this.onMapChange();
      return;
    }
    if (a >= 0xFFB0 && a < 0xFFC0) {
      this.palette[a - 0xFFB0] = v & 0x3F;
      this.coloursDirty = true;
      return;
    }
    switch (a) {
      case 0xFF90: this.init0 = v; this.onMapChange(); return;
      case 0xFF91: {
        const restart = ((this.init1 ^ v) & 0x20) !== 0;
        this.init1 = v;
        if (restart) this.restartTimer();
        this.onMapChange();
        return;
      }
      case 0xFF92: this.irqEnable = v & 0x3F; this.irqPending &= this.irqEnable; return;
      case 0xFF93: this.firqEnable = v & 0x3F; this.firqPending &= this.firqEnable; return;
      case 0xFF94:
        this.timerReload = ((v & 0x0F) << 8) | (this.timerReload & 0xFF);
        this.restartTimer();
        return;
      case 0xFF95: this.timerReload = (this.timerReload & 0xF00) | v; return;
      case 0xFF98: this.vmode = v; return;
      case 0xFF99: this.vres = v; return;
      case 0xFF9A: this.border = v & 0x3F; this.coloursDirty = true; return;
      case 0xFF9B: this.vbank = v; return;
      case 0xFF9C: this.vscroll = v & 0x0F; return;
      case 0xFF9D: this.vofsHi = v; return;
      case 0xFF9E: this.vofsLo = v; return;
      case 0xFF9F: this.hofs = v; return;
      default: return;
    }
  }

  // ── Timer ─────────────────────────────────────────────────────────────

  private restartTimer(): void {
    this.timerCount = this.timerReload === 0 ? 0 : this.timerReload + 1;
  }

  /** Count `n` timer clocks. Returns true if the timer reached zero (TMR was
   *  raised, possibly more than once). */
  count(n: number): boolean {
    if (this.timerCount === 0 || n <= 0) return false;
    if (n < this.timerCount) { this.timerCount -= n; return false; }
    n -= this.timerCount;
    const period = this.timerReload + 1;
    const extra = Math.floor(n / period);
    this.timerCount = period - (n - extra * period);
    // An even number of extra zeros leaves the blink phase as one zero would.
    if ((extra & 1) === 0) this.blink = !this.blink;
    this.raise(GIME_TMR);
    if (this.timerReload === 0) this.timerCount = 0;
    return true;
  }

  /** A line has passed: the slow timer clock. */
  lineTick(): boolean {
    return this.fastTimer ? false : this.count(1);
  }

  // ── Video ─────────────────────────────────────────────────────────────

  /** The vertical offset as a physical address: ($FF9D:$FF9E) x 8. In CoCo
   *  mode only $FF9D bits 7-5 and $FF9E bits 5-0 count (the SAM's offset is
   *  added by the video). */
  get videoBase(): number {
    if (this.cocoMode) return ((this.vofsHi & 0xE0) << 11) | ((this.vofsLo & 0x3F) << 3);
    return (this.vofsHi << 11) | (this.vofsLo << 3);
  }

  saveState(w: StateSink): void {
    w.u8(this.init0); w.u8(this.init1);
    w.u8(this.irqEnable); w.u8(this.firqEnable);
    w.u8(this.irqPending); w.u8(this.firqPending);
    w.u16(this.timerReload); w.u16(this.timerCount); w.bool(this.blink);
    w.u8(this.vmode); w.u8(this.vres); w.u8(this.border); w.u8(this.vbank);
    w.u8(this.vscroll); w.u8(this.vofsHi); w.u8(this.vofsLo); w.u8(this.hofs);
    w.raw(this.mmu); w.raw(this.palette);
  }

  loadState(r: StateSource): void {
    this.init0 = r.u8(); this.init1 = r.u8();
    this.irqEnable = r.u8(); this.firqEnable = r.u8();
    this.irqPending = r.u8(); this.firqPending = r.u8();
    this.timerReload = r.u16(); this.timerCount = r.u16(); this.blink = r.bool();
    this.vmode = r.u8(); this.vres = r.u8(); this.border = r.u8(); this.vbank = r.u8();
    this.vscroll = r.u8(); this.vofsHi = r.u8(); this.vofsLo = r.u8(); this.hofs = r.u8();
    r.rawInto(this.mmu); r.rawInto(this.palette);
    this.coloursDirty = true;
    this.onMapChange();
  }
}
