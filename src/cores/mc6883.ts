/**
 * Motorola MC6883 Synchronous Address Multiplexer (SAM), also sold as the
 * 74LS783/785.
 *
 * A commodity chip (TRS-80 Color Computer 1/2, Dragon 32/64): it divides the
 * 14.31818 MHz master clock for the 6809E and the VDG, multiplexes the
 * dynamic RAM's row and column addresses, decodes the address map, and
 * generates the video display addresses itself.
 *
 * Its control register is sixteen single bits, each written through a pair
 * of addresses in $FFC0-$FFDF: the even address clears the bit and the odd
 * one sets it. The data byte is ignored, and the register cannot be read.
 *
 *   bits  0-2   V0-V2  display mode (row length and row repeat)
 *   bits  3-9   F0-F6  display start, in 512-byte units
 *   bit  10     P1     page select (32K-chip machines)
 *   bits 11-12  R0-R1  CPU rate
 *   bits 13-14  M0-M1  memory size
 *   bit  15     TY     map type (0 = ROM at $8000-$FEFF, 1 = all RAM)
 *
 * The display counter: at the start of each field the SAM loads its counter
 * from F x 512. Each displayed line reads `bytesPerRow` bytes from the
 * counter; the counter moves on to the next row only after the row has been
 * shown `linesPerRow` times (V0-V2 below), so the SAM, not the VDG, decides
 * which bytes are fetched. The machine fetches the bytes and hands them to
 * the VDG, which decides how they are drawn: a game may set the two chips to
 * different modes on purpose.
 *
 *   V2-V0  bytes/row  lines/row   VDG modes it pairs with
 *   000       32         12       alphanumeric, SG4, SG6
 *   001       16          3       CG1, RG1
 *   010       32          3       CG2 (and SG8 with the VDG in alpha mode)
 *   011       16          2       RG2
 *   100       32          2       CG3 (and SG12)
 *   101       16          1       RG3
 *   110       32          1       CG6, RG6 (and SG24)
 *   111       --          --      DMA: no display fetch (modelled as 110)
 *
 * UNVERIFIED (from the datasheet as remembered; check against a scan of the
 * MC6883 datasheet before relying on them):
 *   - V = 111 (DMA) is modelled as the 32x1 geometry; a real SAM does not
 *     fetch the display in that mode.
 *   - the address-dependent rate (R = 01): RAM ($0000-$7FFF) at the slow
 *     rate and $8000-$FEFF at the fast rate are as documented; $FF00-$FFFF
 *     is modelled slow for $FF00-$FF1F (PIA 0) and fast above it.
 *   - in a 16-byte mode the counter's low bit sequence on a real SAM is not
 *     a plain +16 per row when paired with a 32-byte VDG mode; here the
 *     counter steps by `bytesPerRow`.
 *   - P1 and M0-M1 are stored but have no effect on the decode helpers; the
 *     board that owns the RAM decides what they mean for its chips.
 *
 * The core never calls back into the machine.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

/** The SAM's control register window. */
export const MC6883_BASE = 0xFFC0;
export const MC6883_END = 0xFFDF;

/** Master-clock ticks per CPU cycle at the slow (0.89 MHz) and fast
 *  (1.79 MHz) rates: the 14.31818 MHz crystal divided by 16 and by 8. */
export const MC6883_SLOW_TICKS = 16;
export const MC6883_FAST_TICKS = 8;

/** V2-V0 -> [bytes per row, lines per row]. */
const GEOMETRY: readonly (readonly [number, number])[] = [
  [32, 12], [16, 3], [32, 3], [16, 2], [32, 2], [16, 1], [32, 1], [32, 1],
];

export class Mc6883 {
  /** The sixteen control bits, bit n as listed in the header. */
  reg = 0;

  /** The display counter: the next byte address the VDG is fed from. */
  private rowAddr = 0;
  /** Lines the current row has been shown for. */
  private rowLine = 0;

  reset(): void {
    this.reg = 0;
    this.rowAddr = 0;
    this.rowLine = 0;
  }

  /** A CPU write to `addr` in $FFC0-$FFDF: even clears, odd sets the bit
   *  (addr - $FFC0) / 2. Addresses outside the window are ignored. */
  write(addr: number): void {
    const off = (addr & 0xFFFF) - MC6883_BASE;
    if (off < 0 || off > 0x1F) return;
    const bit = 1 << (off >> 1);
    this.reg = (off & 1) !== 0 ? this.reg | bit : this.reg & ~bit;
  }

  // ── Fields of the control register ───────────────────────────────────

  /** V2-V0, the display mode (0-7). */
  get v(): number { return this.reg & 0x07; }
  /** F6-F0, the display start in 512-byte units (0-127). */
  get f(): number { return (this.reg >> 3) & 0x7F; }
  get p1(): boolean { return (this.reg & 0x0400) !== 0; }
  /** R1-R0, the CPU rate (0 slow, 1 address-dependent, 2-3 fast). */
  get r(): number { return (this.reg >> 11) & 0x03; }
  /** M1-M0, the memory size (0 4K, 1 16K, 2 64K, 3 static RAM). */
  get m(): number { return (this.reg >> 13) & 0x03; }
  /** TY: map type 1 puts RAM at $8000-$FEFF too. */
  get ty(): boolean { return (this.reg & 0x8000) !== 0; }

  /** The first display byte of a field: F x 512. */
  get displayBase(): number { return this.f << 9; }
  /** Bytes the current mode fetches per displayed line. */
  get bytesPerRow(): number { return GEOMETRY[this.v][0]; }
  /** Lines each fetched row is displayed for before the counter moves on. */
  get linesPerRow(): number { return GEOMETRY[this.v][1]; }

  // ── Display counter ──────────────────────────────────────────────────

  /** Field sync: reload the counter from the display start. */
  startField(): void {
    this.rowAddr = this.displayBase;
    this.rowLine = 0;
  }

  /** The address the current line's first byte is fetched from (16 bits;
   *  the counter wraps through $FFFF to $0000). */
  get lineAddress(): number { return this.rowAddr; }

  /** The end of a displayed line: count it against the row repeat, and step
   *  the counter to the next row once the row has been shown enough times.
   *  The geometry is read at the line's end, so a mode written mid-field
   *  takes effect from the next line. */
  endLine(): void {
    if (++this.rowLine < this.linesPerRow) return;
    this.rowLine = 0;
    this.rowAddr = (this.rowAddr + this.bytesPerRow) & 0xFFFF;
  }

  // ── Rate and map decode ─────────────────────────────────────────────

  /** Master-clock ticks the CPU cycle addressing `addr` lasts (see the
   *  UNVERIFIED note on the address-dependent rate). */
  cycleTicks(addr: number): number {
    const r = this.r;
    if (r === 0) return MC6883_SLOW_TICKS;
    if (r >= 2) return MC6883_FAST_TICKS;
    const a = addr & 0xFFFF;
    if (a < 0x8000) return MC6883_SLOW_TICKS;
    if (a < 0xFF00) return MC6883_FAST_TICKS;
    return a < 0xFF20 ? MC6883_SLOW_TICKS : MC6883_FAST_TICKS;
  }

  /** `addr` selects RAM rather than a ROM, cartridge or I/O select. Map type
   *  0: RAM is $0000-$7FFF. Map type 1: $0000-$FEFF. $FF00-$FFFF is never RAM
   *  ($FFE0-$FFFF reads the vectors from the BASIC ROM). */
  isRam(addr: number): boolean {
    const a = addr & 0xFFFF;
    return a < 0x8000 || (this.ty && a < 0xFF00);
  }

  saveState(w: StateSink): void {
    w.u16(this.reg); w.u16(this.rowAddr); w.u8(this.rowLine);
  }

  loadState(r: StateSource): void {
    this.reg = r.u16(); this.rowAddr = r.u16(); this.rowLine = r.u8();
  }
}
