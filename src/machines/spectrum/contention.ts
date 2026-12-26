/**
 * ULA contention timing and floating bus emulation.
 *
 * On real hardware the ULA and CPU share the same memory bus. During the
 * 128 T-states of each visible scanline the ULA fetches pixel/attribute data,
 * stalling the CPU whenever it tries to access contended memory. The delay
 * depends on which sub-cycle of the ULA's 8-T-state fetch pattern the access
 * falls on.
 */

import type { ColourCarrier } from '@/display/look.ts';
import type { MachineVariant } from '@/machines/spectrum/variants/machine-variant.ts';
import type { SpectrumMemory } from '@/machines/spectrum/memory.ts';
import { vramBitmapAddr, vramAttrAddr, DISPLAY_HEIGHT } from '@/machines/spectrum/ula.ts';

// ── CPU clock (Hz) ──────────────────────────────────────────────────────
/** 48K Z80 clock: 3.5 MHz. */
export const Z80_CLOCK_48K = 3_500_000;
/** 128K / +2 / +2A / +3 Z80 clock: ~3.5469 MHz (derived from 17.7345 MHz / 5). */
export const Z80_CLOCK_128K = 3_546_900;

// ── Frame timing (T-states per frame) ───────────────────────────────────
/** 48K: 224 T-states/line × 312 lines. */
export const TSTATES_PER_FRAME_48K = 69_888;
/** 128K/+2/+2A/+3: 228 T-states/line × 311 lines. */
export const TSTATES_PER_FRAME_128K = 70_908;

/**
 * The 128K machines' subcarrier is the 17.7345 MHz crystal over 4 and the pixel
 * clock is it over 2.5: 5 cycles to 8 pixels, so 285 to a line of 456. Every line
 * and frame starts at the same phase, which is why they have no dot crawl; the
 * 48K, with a crystal for each, does.
 */
export const COLOUR_CARRIER_128K: ColourCarrier = { perPixel: 5 / 8, perLine: 285, perFrame: 285 * 311 };

/** Pentagon: 224 T-states/line � 320 lines. */
export const TSTATES_PER_FRAME_PENTAGON = 71_680;

/** Model-dependent ULA timing parameters. */
export interface MachineTiming {
  cpuClock: number;
  tStatesPerFrame: number;
  tStatesPerLine: number;
  /** Frame-relative T-state at which contention begins (first ULA fetch). */
  contentionStart: number;
  /** T-states per display line, from contentionStart, in which the CPU can be
   *  held: the 128T of fetches on the Ferranti ULAs. The +2A/+3 gate array starts
   *  2T into its pattern (1,0,7,...) and still has 1T to give at the 129th. */
  contentionLength: number;
  /** Frame-relative T-state of the first display pixel output.
   *  For 48K: 16 vertical-retrace + 48 top-border lines = 64 × 224 = 14336.
   *  May differ from contentionStart because the ULA fetch starts before
   *  pixel output on some models. */
  displayOrigin: number;
  /** How many T-states before a character cell reaches the screen the ULA latches
   *  the border colour for it. On the 48K an OUT ending at T14339-14342 (its I/O
   *  cycle starts at T14335-14338) colours the cell shown from T14336. The 128K
   *  is the same in its own frame. 0 where no test has shown a lead. */
  borderLatchLead: number;
  /** How many T-states INT is held LOW at frame start. */
  intLength: number;
  /** Added to T − contentionStart to give the position in the ULA's fetch
   *  sequence. An IN samples the bus after the fetch it lines up with, so the
   *  first pixel byte is read 3T after contentionStart on the Ferranti ULAs and
   *  6T after it on the +2A/+3 gate array: T14338, T14364 and T14367. */
  floatingBusAdjust: number;
}

export const TIMING_48K: MachineTiming = {
  cpuClock: Z80_CLOCK_48K,
  tStatesPerFrame: TSTATES_PER_FRAME_48K,   // 224 × 312
  tStatesPerLine: 224,
  contentionStart: 14335,
  contentionLength: 128,
  displayOrigin: 14336,     // 64 lines × 224 (16 vertical-retrace + 48 top-border)
  borderLatchLead: 1,
  intLength: 32,
  floatingBusAdjust: -3,
};

/** Timex Computer 2048 Z80 clock: 3.528 MHz. */
export const Z80_CLOCK_TC2048 = 3_528_000;

/**
 * Timex Computer 2048 (SCLD "ULA"): a 3.528 MHz Z80 on a frame the 48K's
 * shape. Fuse's measurements put the Timex contention pattern (6,5,4,3,2,1,0,0
 * as the Ferranti ULA's) at T 14320, 15 T before the 48K's 14335, with the
 * first pixel a T later at 14321; the line is taken as the 48K's 224 T x 312.
 * The Timex literature leaves the exact line length open (226 T is quoted), so
 * these are measured-close figures rather than hardware-verified ones.
 */
export const TIMING_TC2048: MachineTiming = {
  cpuClock: Z80_CLOCK_TC2048,
  tStatesPerFrame: TSTATES_PER_FRAME_48K,   // 224 x 312
  tStatesPerLine: 224,
  contentionStart: 14320,
  contentionLength: 128,
  displayOrigin: 14321,
  borderLatchLead: 0,
  intLength: 32,
  // Unattached ports read 0xFF: there is no floating bus on the Timex ULA.
  floatingBusAdjust: 0,
};

/** Timex Sinclair 2068 frame: 224 T-states/line x 262 lines (the US 60 Hz picture). */
export const TSTATES_PER_FRAME_TS2068 = 58_688;

/**
 * Timex Sinclair 2068 (US, NTSC): the SCLD on the TC2048's 3.528 MHz clock and
 * 224 T line, but a 262-line frame, 3,528,000 / 58,688 = 60.1 Hz. The Timex
 * literature gives the rate (60 Hz) but not where in the frame the picture sits
 * or the exact line count, so the lines are the NTSC standard's and the picture
 * is placed with 16 lines of vertical retrace and 24 of top border (40 lines)
 * ahead of the first pixel, which leaves 30 lines below it. A border larger than
 * that (the "normal" 48-line border) is drawn out of the lines the frame has: its
 * missing rows are painted at the frame's ends. The first pixel and the contention
 * start keep the TC2048's 15 and 16 T lead over a line boundary. Estimated, not
 * hardware-verified.
 */
export const TIMING_TS2068: MachineTiming = {
  cpuClock: Z80_CLOCK_TC2048,
  tStatesPerFrame: TSTATES_PER_FRAME_TS2068,   // 224 x 262
  tStatesPerLine: 224,
  contentionStart: 40 * 224 - 16,
  contentionLength: 128,
  displayOrigin: 40 * 224 - 15,
  borderLatchLead: 0,
  intLength: 32,
  floatingBusAdjust: 0,
};

export const TIMING_128K: MachineTiming = {
  cpuClock: Z80_CLOCK_128K,
  tStatesPerFrame: TSTATES_PER_FRAME_128K,  // 228 × 311
  tStatesPerLine: 228,
  contentionStart: 14361,
  contentionLength: 128,
  // First pixel: contentionStart + 1T, same lead as the 48K's 14335→14336.
  // The Sinclair wiki claims 14364 (63 lines × 228), but azesmbog's
  // real-hardware ULA128 timing test is calibrated to 14361/14362 — emulators
  // tuned to pass it (ESPectrum TS_SCREEN_128=14361 vs TS_SCREEN_48=14335,
  // a +26 model delta) confirm the +1 relationship, not +3.
  displayOrigin: 14362,
  borderLatchLead: 1,
  intLength: 36,
  floatingBusAdjust: -3,
};

export const TIMING_PLUS2A: MachineTiming = {
  cpuClock: Z80_CLOCK_128K,
  tStatesPerFrame: TSTATES_PER_FRAME_128K,  // 228 × 311
  tStatesPerLine: 228,
  contentionStart: 14361,   // Amstrad ASIC ULA fetch starts here
  contentionLength: 129,
  displayOrigin: 14364,     // first pixel output (contentionStart + 3T pipeline)
  borderLatchLead: 0,
  intLength: 32,
  floatingBusAdjust: -6,
};

/**
 * Pentagon 128 and its kin: a 3.5 MHz Z80 on a 224 T-state line like the 48K,
 * but 320 lines per frame (71680 T-states, ~48.83 Hz), and no ULA memory
 * contention. Unlike the 128K it never slows the CPU, which is why timing-tuned
 * Russian demos need it.
 * The first-pixel offset (17988) is the figure Pentagon emulators converge on;
 * it is not hardware-verified here � one forum source quotes 17989.
 */
export const TIMING_PENTAGON: MachineTiming = {
  cpuClock: Z80_CLOCK_48K,
  tStatesPerFrame: TSTATES_PER_FRAME_PENTAGON,  // 224 � 320
  tStatesPerLine: 224,
  contentionStart: 17988,   // nothing is contended; kept for the shared maths
  contentionLength: 128,
  displayOrigin: 17988,
  borderLatchLead: 0,
  intLength: 32,
  floatingBusAdjust: 0,
};

/**
 * Scorpion ZS-256: a 3.5 MHz Z80 on the 48K's 224 T-state line and 312-line
 * frame (69888 T-states), with no ULA memory contention.
 * The first-pixel offset (14344) is the figure one Scorpion reference gives
 * (+9 T-states over the 48K's 14335); an emulator source quotes 14364, so it is
 * not hardware-verified. The Scorpion's "even M1" rule (an M1 fetch from RAM that
 * would start on an odd T-state takes one extra wait) is applied by its CPU
 * wrapper in scorpion.ts, not through the contention tables.
 */
export const TIMING_SCORPION: MachineTiming = {
  cpuClock: Z80_CLOCK_48K,
  tStatesPerFrame: TSTATES_PER_FRAME_48K,   // 224 x 312
  tStatesPerLine: 224,
  contentionStart: 14344,   // nothing is contended; kept for the shared maths
  contentionLength: 128,
  displayOrigin: 14344,
  borderLatchLead: 0,
  intLength: 32,
  floatingBusAdjust: 0,
};

export class Contention {
  readonly timing: MachineTiming;
  private variant: MachineVariant;
  private memory: SpectrumMemory;

  /** T-state counter at start of current frame (set by Spectrum each frame). */
  frameStartTStates = 0;

  /** Cached per-slot contention status. slotContended[slot] is 1 when the
   *  current bank in that 16KB slot is contended, 0 otherwise. Refreshed
   *  on every paging change via refreshSlotMask(); collapses the
   *  isContended -> bankAt -> variant.isContended chain (with virtual
   *  dispatch through the variant strategy) to a single array load on
   *  every memory access. */
  readonly slotContended = new Uint8Array(4);

  /** The last byte the CPU moved to or from contended memory, and the T-state its
   *  memory cycle started. Only kept for the +2A/+3 floating bus. */
  private cpuByte = 0xFF;
  private cpuByteT = -Infinity;

  constructor(variant: MachineVariant, memory: SpectrumMemory) {
    this.variant = variant;
    this.memory = memory;
    this.timing = variant.timing;
    // Own the paging change subscription so the slot cache stays exact
    // even when Contention is used standalone (e.g. unit tests).
    memory.onSlotsChanged = () => this.refreshSlotMask();
    this.refreshSlotMask();
  }

  /** Recompute slotContended from the variant + current bank mapping.
   *  Called by SpectrumMemory whenever slots change (bank switch, special
   *  paging toggle, ROM swap). The variant.isContended check is sub-bank
   *  on some models (e.g. Frontier's odd-bank contention) but every model
   *  in our matrix gives the same answer for any address within a slot,
   *  so caching per-slot is exact. */
  refreshSlotMask(): void {
    const m = this.slotContended;
    const v = this.variant;
    // One representative address per slot is enough — variant.isContended
    // depends only on (slot, bank), not on the offset within the slot.
    m[0] = v.isContended(0x0000, this.memory.bankAt(0x0000)) ? 1 : 0;
    m[1] = v.isContended(0x4000, this.memory.bankAt(0x4000)) ? 1 : 0;
    m[2] = v.isContended(0x8000, this.memory.bankAt(0x8000)) ? 1 : 0;
    m[3] = v.isContended(0xC000, this.memory.bankAt(0xC000)) ? 1 : 0;
  }

  /** True if the given address is in ULA-contended memory. */
  isContended(addr: number): boolean {
    return this.slotContended[addr >>> 14] !== 0;
  }

  /** Returns the contention delay (extra T-states) for the current beam position. */
  contentionDelay(cpuTStates: number): number {
    const t = this.timing;
    const frameTStates = cpuTStates - this.frameStartTStates;
    const offset = frameTStates - t.contentionStart;
    if (offset < 0) return 0;
    const line = (offset / t.tStatesPerLine) | 0;
    if (line >= DISPLAY_HEIGHT) return 0;
    const col = offset - line * t.tStatesPerLine;
    if (col >= t.contentionLength) return 0;
    return this.variant.contentionPattern[col & 7];
  }

  /**
   * Apply I/O contention for port access.
   * On real hardware, the ULA applies contention during I/O cycles based on
   * whether the port address high byte is contended and whether it's a ULA port.
   *
   * Patterns (C = contention delay, N = none, number = sub-cycle T-states):
   *   Contended + ULA (A0=0): C:1, C:3  —  2 contention checks
   *   Contended + non-ULA:    C:1, C:1, C:1, C:1  —  4 checks
   *   Non-contended + ULA:    N:1, C:3  —  1 check
   *   Non-contended + non-ULA: N:4  —  no contention
   *
   * The probe positions walk forward from the START of the IORQ cycle.
   * `offsetIntoCycle` is how far into the cycle the caller's tStates already
   * is: OUTs invoke the port handler at cycle start (0), INs invoke it 3T in
   * (the late sample point tape edge loaders need), so the probes must be
   * anchored back at tStates - 3. Only the contention extras are added to
   * cpu.tStates — the base 4T of the IO cycle stay in the instruction timing.
   */
  applyIOContention(port: number, cpu: { tStates: number }, offsetIntoCycle = 0): void {
    if (!this.variant.hasIOContention) {
      // Amstrad gate array (+2A/+3): no I/O contention.
      // The gate array only applies contention when MREQ is active,
      // and MREQ is not asserted during I/O operations (IORQ instead).
      return;
    }

    // 48K / 128K / +2 (Ferranti ULA): four-case I/O contention
    const isULA = (port & 1) === 0;
    const highContended = this.isContended(port);
    const start = cpu.tStates - offsetIntoCycle;
    let pos = start;

    if (highContended && isULA) {
      // C:1, C:3
      pos += this.contentionDelay(pos);
      pos += 1;
      pos += this.contentionDelay(pos);
      pos -= 1;
    } else if (highContended) {
      // C:1, C:1, C:1, C:1
      pos += this.contentionDelay(pos);
      pos += 1;
      pos += this.contentionDelay(pos);
      pos += 1;
      pos += this.contentionDelay(pos);
      pos += 1;
      pos += this.contentionDelay(pos);
      pos -= 3;
    } else if (isULA) {
      // N:1, C:3
      pos += 1;
      pos += this.contentionDelay(pos);
      pos -= 1;
    }
    cpu.tStates += pos - start;
  }

  /** The CPU moved `val` to or from contended memory, in a cycle that started at
   *  `cpuTStates` (after any contention). Opcode fetches count as reads. */
  holdCpuByte(cpuTStates: number, val: number): void {
    this.cpuByteT = cpuTStates;
    this.cpuByte = val;
  }

  /** Forget the CPU's byte: the T-state clock has been reset. */
  clearCpuByte(): void {
    this.cpuByteT = -Infinity;
  }

  /**
   * Floating bus read: returns whatever the ULA is currently fetching from VRAM.
   * During active display, this is a pixel byte or attribute byte.
   * Outside active display, returns 0xFF.
   * @param screenBank 16KB bank array for the current screen (bank 5 or 7).
   * @param latched Amstrad gate array (+2A/+3) behaviour: the bus holds the
   *   last byte moved to or from contended memory, through the idle half of
   *   each 8T block, the side borders and the vertical border, and bit 0 always
   *   reads 1. That byte is the gate array's own last fetch, or the CPU's if it
   *   came later (see holdCpuByte).
   */
  floatingBusRead(cpuTStates: number, screenBank: Uint8Array, latched = false): number {
    const t = this.timing;
    const frameTStates = cpuTStates - this.frameStartTStates;
    const offset = frameTStates - t.contentionStart + t.floatingBusAdjust;
    let line = (offset / t.tStatesPerLine) | 0;
    let col = offset - line * t.tStatesPerLine;
    let frameOfFetch = 0;
    if (offset < 0 || line >= DISPLAY_HEIGHT) {
      if (!latched) return 0xFF;
      if (offset < 0) frameOfFetch = -t.tStatesPerFrame;
      line = DISPLAY_HEIGHT - 1;  // the picture's last fetch is still held
      col = 127;
    } else if (col >= 128) {
      if (!latched) return 0xFF;
      col = 127;                  // the line's last fetch is still held
    }

    // Measured ULA fetch sequence per 8T block (FUSE / Sinclair Wiki): the
    // ULA fetches two character columns in the first 4 T-states —
    //   pixel n, attr n, pixel n+1, attr n+1 —
    // then releases the bus for the remaining 4 T-states (reads as 0xFF).
    // Addresses from vramBitmapAddr/vramAttrAddr are 64K-space; subtract 0x4000
    // because screenBank is indexed from 0 within the 16KB bank.
    let phase = col & 7;
    if (phase >= 4) {
      if (!latched) return 0xFF;  // bus idle half of the block
      phase = 3;                  // gate array: last fetch (attr n+1) latched
    }
    const charCol = ((col >> 3) << 1) | (phase >> 1);

    if (latched) {
      // Both sides on the scale of `offset`: when this fetch was on the bus, and
      // when the CPU's byte was, 2T into its memory cycle. The gate array only
      // lets the CPU in between fetches, so the two never land together.
      const fetched = frameOfFetch + line * t.tStatesPerLine + (col & ~7) + phase;
      const moved = this.cpuByteT + 2 - cpuTStates + offset;
      if (moved > fetched && this.cpuByteT <= cpuTStates) return this.cpuByte | 1;
    }

    const value = phase & 1
      ? screenBank[vramAttrAddr(line, charCol) - 0x4000]      // Attribute byte
      : screenBank[vramBitmapAddr(line) - 0x4000 + charCol];  // Pixel byte
    return latched ? value | 1 : value;
  }
}
