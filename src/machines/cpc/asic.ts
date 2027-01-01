/**
 * Amstrad ASIC (40489) — the Plus range's gate-array successor.
 *
 * Used by:
 *   - CPC 6128Plus (6128+): replaces the 40010 gate array, the 6128 PAL, the
 *     CRTC 6845, the 8255 PPI, and the uPD765A in a single chip.
 *   - GX4000: the console variant — same ASIC, no disk, no tape.
 *
 * The ASIC is a strict superset of the gate array: it adds a 12-bit palette
 * (4096 colours), 16 hardware sprites, hardware H/V soft scroll + horizontal
 * split screen, a programmable raster interrupt, 3-channel DMA sound feeding
 * the AY-3-8912, an RMR2 banking surface, and a cartridge ROM port. All of
 * these extra features live behind an "ASIC lock": until software writes the
 * 16-byte unlock sequence to the CRTC register-select port, the ASIC behaves
 * bit-for-bit like the discrete gate array, so unmodified CPC software runs
 * unchanged.
 *
 * `Asic` extends `GateArray` and inherits the locked-mode behaviour — pen/mode
 * latching, the 52-line flyback interrupt, mode-0/1/2 rendering. Phase 2 adds
 * the unlock sequence, ASIC RAM paging, the extended 12-bit palette, and the
 * RMR2 banking surface. Phase 3+ adds sprites, scroll, split, raster IRQ and
 * DMA sound as overrides on top.
 *
 * Hot-path note: ASIC-paged writes go through `cpuWrite()` once per CPU store
 * (tier 3), not per-T-state (tier 1/2). The `locked` short-circuit keeps the
 * non-Plus cost to zero.
 */

import { CPC_SCREEN_WIDTH, CPC_BORDER_LEFT, CPC_BORDER_TOP, CPC_PALETTES } from '@/machines/cpc/constants.ts';
import { GateArray, FN_RMR } from '@/machines/cpc/gate-array.ts';
import type { CrtcLine } from '@/cores/crtc-6845.ts';

/**
 * The key poked through the CRTC register-select port (&BC00) that arms the
 * ASIC lock; the byte after it then selects the resulting state by its VALUE
 * (see UNLOCK_BYTE). Two bytes come before the key to synchronise the matcher:
 * any non-zero byte, then a zero. Source: Amstrad's "Arnold V" specification
 * (revised), section 2.11 "Locking of enhanced features".
 *
 * The first byte really is any non-zero one: Batman The Movie sends FF 00, but
 * World of Sports, Tennis Cup 2, Skeet Shoot and others send 01 00. More zeros
 * may follow: Switchblade's only attempt starts FF 00 00.
 */
const UNLOCK_KEY: readonly number[] = [
  0xFF, 0x77, 0xB3, 0x51, 0xA8, 0xD4, 0x62,
  0x39, 0x9C, 0x46, 0x2B, 0x15, 0x8A, 0xCD,
];
/** Matcher positions before the key: waiting for a non-zero byte, waiting for
 *  the zero after it, then synchronised (the key's first byte is next). */
const SYNC_NONZERO = 0;
const SYNC_ZERO = 1;
const SYNC_DONE = 2;

/** The value of the byte following the key that unlocks the ASIC.
 *  Any other value locks it — independent of the current lock state (see
 *  snoopRegisterSelect). */
const UNLOCK_BYTE = 0xEE;

/** Mask selecting the top three bits — %101xxxxx = RMR2 escape in the GA
 *  command byte (FN_RMR = %100xxxxx with bit 5 set). */
const RMR2_MASK = 0xE0;
/** The %101 prefix that distinguishes RMR2 from a plain FN_RMR byte. */
const RMR2_PREFIX = 0xA0;

/** ASIC RAM regions within the 16 KB register window (CPU addresses
 *  &4000–&7FFF while paged). Offsets are within `registerPage`. */
const ASIC_SPRITE_PIXELS_OFFSET = 0x0000;   // &4000 — 16 sprites × 256 bytes (4 KB)
const ASIC_SPRITE_ATTRS_OFFSET = 0x2000;    // &6000 — 16 sprites × 8 bytes (128 B)
const ASIC_PALETTE_OFFSET = 0x2400;         // &6400 — 32 pens × 2 bytes (64 B)
const ASIC_PALETTE_BYTES = 32 * 2;
const ASIC_RASTER_IRQ_OFFSET = 0x2800;      // &6800 — raster interrupt scanline
const ASIC_SPLIT_SCANLINE_OFFSET = 0x2801;  // &6801 — split scanline
const ASIC_SPLIT_ADDR_HI_OFFSET = 0x2802;   // &6802 — split address high
const ASIC_SPLIT_ADDR_LO_OFFSET = 0x2803;   // &6803 — split address low
const ASIC_SCROLL_OFFSET = 0x2804;          // &6804 — scroll / extend border
const ASIC_VECTOR_OFFSET = 0x2805;          // &6805 — interrupt vector
/** &6808-&680F — the eight analogue input channels (read-only). */
const ASIC_ANALOGUE_OFFSET = 0x2808;
const ASIC_ANALOGUE_CHANNELS = 8;
/**
 * Analogue channel values at power-on, 6 bits each. ADC0-ADC3 are the
 * analogue joystick port's X1, Y1, X2, Y2 (0 = left / up, &3F = right /
 * down), here a centred stick (&20). ADC4-ADC7 are not brought out: ADC4 and
 * ADC6 are tied to +5V and read &3F, ADC5 and ADC7 to ground and read &00
 * (CPCWiki, "Analog Joysticks", from measurements of a real Plus).
 */
const ANALOGUE_DEFAULTS = [0x20, 0x20, 0x20, 0x20, 0x3F, 0x00, 0x3F, 0x00] as const;
const ASIC_DMA_CHAN_OFFSET = 0x2C00;        // &6C00 — 3 channels × 4 bytes
const ASIC_DMA_DCSR_OFFSET = 0x2C0F;        // &6C0F — DMA control/status

/** DCSR interrupt bits for DMA channels 0, 1 and 2: D6, D5 and D4, the other way
 *  round from the enables in D0-D2 (revised "Arnold V" specification; measured
 *  too, cpctech "Furthur ASIC Information"). */
const DCSR_CHANNEL_INTERRUPT = [0x40, 0x20, 0x10] as const;
/** DCSR D7: the last interrupt acknowledged was the raster one. */
const DCSR_RASTER = 0x80;

/** Bits 2-0 of the interrupt vector: the source being acknowledged. */
const VECTOR_RASTER = 0x06;
const VECTOR_CHANNEL = [0x04, 0x02, 0x00] as const;
/** IVR at power-on: D0 is set and the rest is undefined. */
const IVR_RESET = 0xF9;

/** Bytes `captureDmaState` gives. */
export const ASIC_DMA_STATE_BYTES = 27;

/** One DMA sound channel as the debugger sees it. */
export interface DmaDebug {
  readonly source: number;
  readonly pausePrescaler: number;
  readonly pauseLeft: number;
  readonly loopCounter: number;
  readonly loopStart: number;
  readonly enabled: boolean;
  readonly interruptPending: boolean;
}

/** Number of hardware sprites the ASIC renders (fixed in hardware). */
const SPRITE_COUNT = 16;
/** Native sprite dimensions in pixels (each axis independently magnified). */
const SPRITE_NATIVE = 16;

/**
 * Expand a 4-bit channel value (0–15) to 8 bits by scaling ×17, matching the
 * ASIC's analogue output stage: 0→0, 1→17, …, 15→255. (Nibble replication.)
 */
function nibbleToByte(n: number): number {
  return n | (n << 4);
}

/**
 * Decode a 2-bit magnification field into a pixel multiplier per the Arnold V
 * spec: %00 = not displayed (0×), %01 = 1×, %10 = 2×, %11 = 4×. A 0 on either
 * axis hides the sprite.
 */
function magToMultiplier(mag: number): number {
  return mag === 0 ? 0 : mag === 1 ? 1 : mag === 2 ? 2 : 4;
}

export class Asic extends GateArray {
  /**
   * ASIC lock state. True at reset: every Plus extension is hidden and the
   * chip answers like a discrete 40010 gate array. Changed by the
   * unlock sequence poked through the CRTC register-select port.
   */
  locked = true;

  /** Position in the unlock-sequence matcher: one of the SYNC_ values, then
   *  SYNC_DONE plus the key bytes matched. After the whole key, the next poke
   *  sets the lock state. */
  private unlockKeyPosition = SYNC_NONZERO;

  /**
   * The 16 KB ASIC register window that software sees at CPU &4000–&7FFF when
   * the RMR2 bit-4 pages it in. Stores every write so reads mirror back. Phase
   * 3 will keep sprite/attribute data here too; Phase 2 only consumes the
   * palette range at offset 0x2400.
   */
  readonly registerPage = new Uint8Array(0x4000);

  /** The analogue inputs as the joystick port presents them (channels 0-7,
   *  6 bits). Driven by the host's sticks, not by a reset. */
  readonly analogue = Uint8Array.from(ANALOGUE_DEFAULTS);

  constructor() {
    super();
    this.registerPage[ASIC_VECTOR_OFFSET] = IVR_RESET;
    this.syncAnalogue();
  }

  /**
   * The 12-bit decoded palette: 32 ABGR entries. Pens 0–15 are background
   * (shared with the inherited GA pens), pen 16 is the border, pens 17–31 are
   * sprite colours (Phase 3 consumes those). Until software writes the ASIC
   * palette explicitly, this defaults to the measured ASIC levels converted
   * from the GA's 5-bit colour codes.
   */
  readonly asicPalette = new Uint32Array(32);

  /** True when the ASIC register window is currently mapped at CPU &4000. */
  asicPageVisible = false;

  // ── Phase 3: sprites, scroll, split, raster IRQ ────────────────────────
  // The register names in brackets are the ones in the "Arnold V" specification.

  /** Programmable raster interrupt scan line (PRI, &6800). 0 = legacy 52-line
   *  flyback. */
  rasterInterruptLine = 0;
  /** Screen split scan line (SPLT, &6801), from frame start, at which the
   *  CRTC's MA is force-loaded from `splitStartAddress`. 0 disables the split. */
  splitLine = 0;
  /** Screen split secondary start address (SSA, &6802-&6803). */
  splitStartAddress = 0;
  /** Soft scroll control (SSCR, &6804) bits 3-0: horizontal delay of the
   *  display, in mode-2 pixels (0–15). */
  scrollPixels = 0;
  /** SSCR bits 6-4: sub-row vertical scroll, in scanlines (0–7). */
  scrollLines = 0;
  /** SSCR bit 7: the border covers the first 16 px of each display line. */
  leftBorderExtended = false;
  /** Interrupt vector register (IVR, &6805): the top 5 bits of the IM 2 vector. */
  interruptVectorBase = 0xF8;
  /** IVR bit 0 clear: an acknowledge clears the DMA interrupt it answers. */
  private dmaAutoClear = false;

  /** Scanline counter from frame start, used by the raster IRQ + split. Reset
   *  in `beginFrame`. Separate from the inherited `rasterCount` (which wraps
   *  at 52 for the legacy flyback). */
  private frameLine = 0;

  /** The CRTC's natural `maRow` captured at the split line, so the split region
   *  can track the CRTC's address progression as an offset from `splitStartAddress`. */
  private splitCrtcAddress = 0;

  /** Byte-address offset for the current scanline's vertical soft scroll,
   *  computed by `applyScrollAndSplit` and consumed by `videoAddress`. Zero
   *  whenever scroll doesn't apply (locked, or scrollLines=0). */
  private scrollAddressOffset = 0;

  // ── Phase 5: DMA sound (3 channels feeding the AY-3-8912) ─────────────
  /** Per-channel DMA state: the source address (SAR), the pause prescaler
   *  (PPR), and the counters the instructions work on. Each channel executes one instruction per HSYNC
   *  while enabled and not paused. Source addresses target base 64 KB RAM. */
  private readonly dma = [
    { source: 0, pausePrescaler: 0, pauseLeft: 0, loopCounter: 0, loopStart: 0, enabled: false, interruptPending: false },
    { source: 0, pausePrescaler: 0, pauseLeft: 0, loopCounter: 0, loopStart: 0, enabled: false, interruptPending: false },
    { source: 0, pausePrescaler: 0, pauseLeft: 0, loopCounter: 0, loopStart: 0, enabled: false, interruptPending: false },
  ];
  /** The raster interrupt, from the 52-line counter or PRI, is waiting. It and the
   *  channels' own flags together make `interruptRequested`. */
  private rasterInterruptPending = false;
  /** DCSR D7: the last interrupt acknowledged was the raster one. */
  private rasterAcknowledged = false;
  /** Wired by the machine: read a 16-bit little-endian word from base 64 KB
   *  RAM (used by the DMA engine to fetch instructions). */
  readRam16: (addr: number) => number = () => 0;
  /** Wired by the machine: write an AY-3-8912 register (LOAD instruction). */
  writeAy: (reg: number, val: number) => void = () => {};

  /** Wired by the machine: swap slot 1's read/write source between RAM and the
   *  ASIC register page. */
  onAsicPage: (visible: boolean) => void = () => {};

  /** Wired by the machine: bank a cartridge ROM page into the lower-ROM slot
   *  (RMR2 D2–D0 page, D4–D3 overlay position). */
  onLowerRomBank: (page: number, slot: number) => void = () => {};

  /** Override of the GA command-byte decoder: in unlocked state, the %101
   *  prefix selects RMR2 (the Plus banking surface) instead of plain RMR. */
  write(val: number): void {
    if (!this.locked && (val & RMR2_MASK) === RMR2_PREFIX) {
      this.writeRmr2(val);
      return;
    }
    super.write(val);
    // Bit 4 of the mode and ROM enable register clears the raster interrupt.
    if ((val & 0xC0) === FN_RMR && (val & 0x10) !== 0) {
      this.rasterInterruptPending = false;
      this.updateInterruptLine();
    }
  }

  /**
   * Decode an RMR2 byte (unlocked-only secondary ROM mapping register).
   *
   * RMR2 layout (Arnold V / Grimware):
   *   %101  D4 D3  D2 D1 D0
   *   D4–D3 = lower-ROM overlay position AND ASIC register-page enable:
   *     00 → lower ROM at &0000, register page off
   *     01 → lower ROM at &4000, register page off
   *     10 → lower ROM at &8000, register page off
   *     11 → lower ROM at &0000, register page ON at &4000–&7FFF
   *   D2–D0 = which of the low 8 cartridge ROM pages backs the lower ROM.
   *
   * The register page is enabled ONLY when D4=D3=1 — a bit-4-only test wrongly
   * pages it in for the &8000 lower-ROM position (D4=1,D3=0), which real Plus
   * software uses for banking.
   */
  private writeRmr2(val: number): void {
    const d4d3 = (val >>> 3) & 0x03;
    const page = val & 0x07;
    const wantPage = d4d3 === 0x03;
    if (wantPage !== this.asicPageVisible) {
      this.asicPageVisible = wantPage;
      this.onAsicPage(wantPage);
    }
    // Lower-ROM overlay slot: 01 → &4000 (slot 1), 10 → &8000 (slot 2),
    // 00/11 → &0000 (slot 0).
    const slot = d4d3 === 0x01 ? 1 : d4d3 === 0x02 ? 2 : 0;
    this.onLowerRomBank(page, slot);
  }

  /**
   * Snoop a write to the CRTC register-select port (&BC00). The CRTC ignores
   * out-of-range register selects; the ASIC matches the byte against the
   * unlock sequence and decodes the 17th (final) byte to set `locked` once
   * the full sequence plus that byte arrive. Called from `cpc-io.ts` BEFORE
   * the regular CRTC select so both chips always see the byte.
   *
   * State machine:
   *   - synchronise: a non-zero byte, then one or more zeros.
   *   - the key: expect each UNLOCK_KEY byte in turn. A wrong byte restarts,
   *     but still counts towards the next synchronisation.
   *   - the full key has been seen; this last byte's VALUE
   *     decides the resulting state — UNLOCK_BYTE (0xEE) unlocks, any other
   *     value locks (Arnold V / Grimware ASIC docs). This is independent of
   *     the current lock state: resending the whole sequence + 0xEE while
   *     already unlocked stays unlocked, it does not toggle back to locked.
   */
  snoopRegisterSelect(val: number): void {
    const pos = this.unlockKeyPosition;
    if (pos >= SYNC_DONE + UNLOCK_KEY.length) {
      this.setLocked(val !== UNLOCK_BYTE);
      this.unlockKeyPosition = SYNC_NONZERO;
      return;
    }
    if (pos >= SYNC_DONE && val === UNLOCK_KEY[pos - SYNC_DONE]) {
      this.unlockKeyPosition++;
      return;
    }
    // Synchronising, or a wrong byte, which counts as synchronising too. Every
    // key byte is non-zero, so a zero after the first byte always follows one,
    // or another zero, and more zeros do not lose the synchronisation.
    if (val !== 0) this.unlockKeyPosition = SYNC_ZERO;
    else if (pos !== SYNC_NONZERO) this.unlockKeyPosition = SYNC_DONE;
  }

  /** Centralised lock-state mutator — leaves room for side-effects (clearing
   *  Plus register state on a re-lock) as later phases land. */
  private setLocked(locked: boolean): void {
    if (this.locked === locked) return;
    this.locked = locked;
    if (locked && this.asicPageVisible) {
      // Re-locking hides the ASIC window immediately.
      this.asicPageVisible = false;
      this.onAsicPage(false);
    }
  }

  /**
   * Route a CPU write that landed inside the ASIC register window. Stores the
   * byte (so a follow-up read mirrors it back) and applies register-specific
   * side-effects. Phase 2 owns the palette; Phase 3 adds scroll/split/raster
   * IRQ; Phase 5 will add DMA.
   */
  cpuWrite(offset: number, val: number): void {
    // The analogue inputs are read-only: a write leaves the channel's value.
    if (offset >= ASIC_ANALOGUE_OFFSET && offset < ASIC_ANALOGUE_OFFSET + ASIC_ANALOGUE_CHANNELS) return;
    if (offset >= ASIC_DMA_CHAN_OFFSET && offset <= ASIC_DMA_DCSR_OFFSET) {
      this.writeDma(offset - ASIC_DMA_CHAN_OFFSET, val & 0xFF);
      return;
    }
    this.registerPage[offset] = val & 0xFF;
    if (offset >= ASIC_PALETTE_OFFSET &&
        offset < ASIC_PALETTE_OFFSET + ASIC_PALETTE_BYTES) {
      this.writePaletteReg(offset - ASIC_PALETTE_OFFSET, val);
      return;
    }
    // Phase 3 control registers — each is a single byte with side-effects.
    switch (offset) {
      case ASIC_RASTER_IRQ_OFFSET:
        this.rasterInterruptLine = val & 0xFF;
        return;
      case ASIC_SPLIT_SCANLINE_OFFSET:
        this.splitLine = val & 0xFF;
        // Nothing else happens on the write. The register is only an input to
        // the ASIC's comparison with the CRTC's row and raster counters, and
        // may be rewritten at any time (cpctech, "Furthur ASIC Information",
        // "Screen Split").
        return;
      case ASIC_SPLIT_ADDR_HI_OFFSET:
        this.splitStartAddress = (this.splitStartAddress & 0x00FF) | ((val & 0x3F) << 8);
        return;
      case ASIC_SPLIT_ADDR_LO_OFFSET:
        this.splitStartAddress = (this.splitStartAddress & 0xFF00) | (val & 0xFF);
        return;
      case ASIC_SCROLL_OFFSET:
        this.leftBorderExtended = (val & 0x80) !== 0;
        this.scrollLines = (val >>> 4) & 0x07;
        this.scrollPixels = val & 0x0F;
        return;
      case ASIC_VECTOR_OFFSET:
        this.interruptVectorBase = val & 0xF8;
        this.dmaAutoClear = (val & 0x01) === 0;
        return;
    }
  }

  /**
   * A write to the DMA registers, &6C00-&6C0F. Each channel has four bytes: the
   * source address low and high, the prescaler, and one that does nothing. &6C0F
   * is the control and status register (DCSR): bits 0-2 enable channels 0-2, and
   * a 1 in a channel's interrupt bit clears its interrupt. Bit 7 is read only.
   *
   * None of these can be read back: every address here reads the DCSR (revised
   * "Arnold V" specification; cpctech, "Furthur ASIC Information").
   */
  private writeDma(reg: number, val: number): void {
    if (reg < 12) {
      const ch = this.dma[reg >> 2];
      switch (reg & 3) {
        case 0: ch.source = (ch.source & 0xFF00) | val; break;
        case 1: ch.source = (ch.source & 0x00FF) | (val << 8); break;
        case 2: ch.pausePrescaler = val; break;
      }
    } else if (reg === ASIC_DMA_DCSR_OFFSET - ASIC_DMA_CHAN_OFFSET) {
      for (let c = 0; c < 3; c++) {
        this.dma[c].enabled = (val & (1 << c)) !== 0;
        if (val & DCSR_CHANNEL_INTERRUPT[c]) this.dma[c].interruptPending = false;
      }
      this.updateInterruptLine();
    }
  }

  /** Set analogue input `channel` (0-7) to a 6-bit value. Reads of &6808+
   *  see it at once (the register window is the CPU's view of this page). */
  setAnalogue(channel: number, value: number): void {
    if (channel < 0 || channel >= ASIC_ANALOGUE_CHANNELS) return;
    this.analogue[channel] = value & 0x3F;
    this.registerPage[ASIC_ANALOGUE_OFFSET + channel] = this.analogue[channel];
  }

  /** Put the live analogue values back into the register page after it has
   *  been cleared or loaded wholesale. */
  private syncAnalogue(): void {
    this.registerPage.set(this.analogue, ASIC_ANALOGUE_OFFSET);
  }

  /** The three DMA channels and the raster interrupt, for the debugger. */
  debugDma(): { readonly channels: readonly DmaDebug[]; readonly rasterInterruptPending: boolean } {
    return {
      channels: this.dma.map(c => ({
        source: c.source, pausePrescaler: c.pausePrescaler, pauseLeft: c.pauseLeft,
        loopCounter: c.loopCounter, loopStart: c.loopStart, enabled: c.enabled, interruptPending: c.interruptPending,
      })),
      rasterInterruptPending: this.rasterInterruptPending,
    };
  }

  /** Recompute the DCSR and put it at every address that reads it. */
  private writeDcsr(): void {
    let v = this.rasterAcknowledged ? DCSR_RASTER : 0;
    for (let c = 0; c < 3; c++) {
      if (this.dma[c].enabled) v |= 1 << c;
      if (this.dma[c].interruptPending) v |= DCSR_CHANNEL_INTERRUPT[c];
    }
    this.registerPage.fill(v, ASIC_DMA_CHAN_OFFSET, ASIC_DMA_DCSR_OFFSET + 1);
  }

  /** The interrupt line is active while any of the four sources is waiting. */
  private updateInterruptLine(): void {
    this.interruptRequested = this.rasterInterruptPending
      || this.dma[0].interruptPending || this.dma[1].interruptPending || this.dma[2].interruptPending;
    this.writeDcsr();
  }

  /**
   * Advance one DMA tick — called once per HSYNC after the GA's own per-line
   * work. Each enabled, non-paused channel fetches one 16-bit instruction
   * from base 64 KB RAM at its source address and executes it. Bits 14-12
   * say what it does, and bit 15 is not looked at:
   *
   *   0x0 (0x0RDD) — LOAD R,DD: write DD to PSG register R (R in bits 11:8).
   *   0x1 (0x1NNN) — PAUSE N: pause for N ticks (N in bits 11:0, 0 < N ≤ 4095).
   *   0x2 (0x2NNN) — REPEAT N: set loop counter to N (0 < N ≤ 4095), loop body
   *                    starts at the next instruction.
   *   0x3          — Reserved (do not use): it does both.
   *   0x4 (0x400x) — Control group: bit 0 = LOOP, bit 4 = INT, bit 5 = STOP.
   *                   Sub-bits can be OR'd (e.g. 0x4030 = INT|STOP).
   *
   * PAUSE 0 and REPEAT 0 do nothing. Source: "Arnold V" specification, section
   * 2.6; the way the opcode bits are decoded, cpctech, "Furthur ASIC Information".
   */
  stepDma(): void {
    if (this.locked) return;
    for (let chanIdx = 0; chanIdx < this.dma.length; chanIdx++) {
      const ch = this.dma[chanIdx];
      if (!ch.enabled) continue;
      if (ch.pauseLeft > 0) { ch.pauseLeft--; continue; }
      const instr = this.readRam16(ch.source & 0xFFFF);
      ch.source = (ch.source + 2) & 0xFFFF;
      this.executeDma(ch, instr);
    }
  }

  /** Execute one DMA instruction: a LOAD, or whatever bits 12-14 ask for. */
  private executeDma(ch: { source: number; pausePrescaler: number; pauseLeft: number; loopCounter: number; loopStart: number; enabled: boolean; interruptPending: boolean; }, instr: number): void {
    const n = instr & 0x0FFF;
    if ((instr & 0x7000) === 0) {
      // LOAD R,DD — write data byte DD to PSG register R.
      this.writeAy(n >>> 8, instr & 0xFF);
      return;
    }
    // PAUSE N — stall the channel for N × (PPR+1) HSYNC periods, where PPR is
    // the channel's own prescaler register (0-255).
    if (instr & 0x1000) ch.pauseLeft = n * (ch.pausePrescaler + 1);
    // REPEAT N — take the LOOP that follows N times, back to the next instruction.
    if ((instr & 0x2000) && n !== 0) {
      ch.loopCounter = n;
      ch.loopStart = ch.source;
    }
    // Control group (NOP / LOOP / INT / STOP). Sub-bits can be OR'd.
    if (instr & 0x4000) {
      if ((instr & 0x01) && ch.loopCounter > 0) {
        ch.loopCounter--;
        ch.source = ch.loopStart;
      }
      if (instr & 0x10) ch.interruptPending = true;
      if (instr & 0x20) ch.enabled = false;
      if (instr & 0x30) this.updateInterruptLine();
    }
  }

  /** The channel an acknowledge answers when the raster interrupt is not waiting:
   *  2 comes before 1, and 1 before 0. */
  private interruptingChannel(): number {
    return this.dma[2].interruptPending ? 2 : this.dma[1].interruptPending ? 1 : 0;
  }

  /**
   * The vector the ASIC puts on the bus for the interrupt about to be
   * acknowledged, which only IM 2 looks at. The raster interrupt comes first,
   * then DMA channels 2, 1 and 0 (revised "Arnold V" specification, "Interrupt
   * service").
   */
  interruptVector(): number {
    return this.interruptVectorBase
      | (this.rasterInterruptPending ? VECTOR_RASTER : VECTOR_CHANNEL[this.interruptingChannel()]);
  }

  /**
   * The CPU has taken an interrupt, in any interrupt mode. The raster interrupt is
   * always cleared by this. A DMA one waits for a write to the DCSR, unless IVR bit
   * 0 is clear; until then it keeps the line active and interrupts again.
   */
  acknowledgeInterrupt(): void {
    super.acknowledgeInterrupt();
    this.rasterAcknowledged = this.rasterInterruptPending;
    if (this.rasterInterruptPending) this.rasterInterruptPending = false;
    else if (this.dmaAutoClear) this.dma[this.interruptingChannel()].interruptPending = false;
    this.updateInterruptLine();
  }

  get rasterInterruptRequested(): boolean { return this.rasterInterruptPending; }

  restoreInterruptRequest(requested: boolean): void {
    this.rasterInterruptPending = requested;
    this.updateInterruptLine();
  }

  /**
   * Decode one byte of the 2-byte ASIC palette entry. Each pen occupies two
   * bytes in ASIC RAM at offset `pen * 2`:
   *   byte 0 (even): R in high nibble, B in low nibble
   *   byte 1 (odd) : G in low nibble (high nibble unused)
   * Each channel 0–15 is scaled to 0–255 by nibble replication (×17), matching
   * the ASIC's analogue DAC. The result is packed ABGR for the renderer.
   */
  private writePaletteReg(idx: number, val: number): void {
    const pen = idx >>> 1;
    if (pen >= 32) return;
    const isGreenByte = (idx & 1) === 1;
    const current = this.asicPalette[pen];
    // Pack to the renderer's little-endian RGBA word: A<<24 | B<<16 | G<<8 | R
    // (matching constants.ts packRgb). Alpha is forced opaque — a palette entry
    // with alpha 0 renders transparent/black, which is why unlocked Plus screens
    // came out blank.
    if (isGreenByte) {
      const g = nibbleToByte(val & 0x0F);
      this.asicPalette[pen] = (0xFF000000 | (current & 0x00FF00FF) | (g << 8)) >>> 0;
    } else {
      const r = nibbleToByte((val >>> 4) & 0x0F);
      const b = nibbleToByte(val & 0x0F);
      this.asicPalette[pen] = (0xFF000000 | (current & 0x0000FF00) | (b << 16) | r) >>> 0;
    }
  }

  /**
   * Mirror a classic FN_COLOUR write (pen 0-15, or 16 for the border) into
   * the ASIC's own 12-bit palette RAM — real hardware does this unconditionally
   * (locked or not), so old-style colour code keeps working once a game unlocks
   * the extended features without ever touching &6400 directly. Uses the
   * `basic` colour map (the exact ASIC 12-bit register value expanded to
   * 8-bit-per-channel — see constants.ts) since asicPalette itself only ever
   * holds that idealized representation, never a "measured" analogue tint.
   */
  protected onPenColourChanged(pen: number, hwColour: number): void {
    this.asicPalette[pen] = CPC_PALETTES.basic[hwColour & 0x1F];
  }

  // ── Rendering: 12-bit palette when unlocked ───────────────────────────

  /** Border colour: the ASIC's pen 16 (12-bit) once unlocked, else the classic
   *  Gate-Array border. */
  protected borderColor(): number {
    return this.locked ? super.borderColor() : this.asicPalette[16];
  }

  /** Drawing pens: the ASIC's 12-bit pens 0–15 once unlocked, else the classic
   *  Gate-Array pens. A Plus game programs colour through the ASIC palette RAM
   *  (&6400), so a locked-mode pens[] lookup would render the wrong colours (in
   *  practice a near-uniform screen). */
  protected refreshPenLut(): void {
    if (this.locked) { super.refreshPenLut(); return; }
    for (let p = 0; p < 16; p++) this.penLut[p] = this.asicPalette[p];
  }

  /** Soft scroll register (&6804) bits 3–0: the line's pixels are delayed by
   *  0–15 mode-2 pixels inside the display window, so the screen moves right
   *  and its last pixels go behind the right border (CPCWiki "ASIC", SSCR). */
  protected pixelDelay(): number {
    return this.locked ? 0 : this.scrollPixels;
  }

  /** Soft scroll register bit 7: the border covers the first two bytes (16
   *  mode-2 pixels) of every display line, hiding the data a horizontal
   *  scroll exposes at the left (CPCWiki "ASIC", SSCR). */
  protected leftBorderMask(): number {
    return !this.locked && this.leftBorderExtended ? 16 : 0;
  }

  // ── Phase 3: per-frame hooks ──────────────────────────────────────────

  /**
   * Per-frame setup. Calls the GA's framebuffer-clear (which fills the buffer
   * with the border colour) and resets the Plus per-frame counters so the
   * raster IRQ and split-scanline logic start at frame-line 0.
   */
  beginFrame(px: Uint32Array): void {
    super.beginFrame(px);
    this.frameLine = 0;
  }

  /**
   * True while the 52-line counter is the raster interrupt source: always when
   * locked, and when unlocked with a raster interrupt line of 0. The two
   * sources are never active together (cpctech, "Interrupts on the CPC/CPC+",
   * "Interrupts in the CPC+"; "Arnold V" specification, section 2.4).
   */
  private get countsLinesForInterrupt(): boolean {
    return this.locked || this.rasterInterruptLine === 0;
  }

  /**
   * HSYNC. The Gate Array half always runs: the screen mode is latched and the
   * 52-line counter steps and wraps as on a CPC. With a raster interrupt line
   * set, only the counter's interrupt request is held back, so 52-line
   * interrupts are in the right place when the line goes back to 0 (cpctech,
   * "Interrupts in the CPC+").
   *
   * Which HSYNC: the ASIC compares the register with the CRTC's row and raster
   * counters, (row << 3) | raster, so line 0 is the first line of the frame
   * (cpctech, "Furthur ASIC Information", "Raster Interrupts"), and the
   * interrupt comes "at the end of the scan line specified" ("Arnold V",
   * section 2.4), in that line's own HSYNC. `frameLine` counts from 0 at the
   * same place and steps after the comparison, so line N interrupts on the
   * (N+1)th HSYNC of the frame. Line N is already drawn by then: what the
   * interrupt routine changes first shows on line N+1.
   *
   * The register has 8 bits and so has the comparison: 10 also matches line
   * 266 (CPCWiki, "ASIC", "Programmable raster interrupt"). Fire and Forget II
   * depends on it: it asks for line 46 and sets up its frame at line 302.
   *
   * The request itself leaves the 52-line counter alone. It is the interrupt
   * acknowledge that clears the counter's bit 5, whichever source asked, which
   * keeps the next 52-line interrupt at least 32 lines away (cpctech,
   * "Interrupts in the CPC+"); see `acknowledgeInterrupt`.
   *
   * `frameLine` stands in for (row << 3) | raster, which it equals with the
   * usual 8-line rows. The real interrupt comes 10us after the HSYNC begins
   * whatever its width; here it comes with the end of the HSYNC.
   */
  onHSync(): void {
    this.interruptRequested = false;
    super.onHSync();
    this.takeRasterRequest(this.countsLinesForInterrupt
      ? this.interruptRequested
      : (this.frameLine & 0xFF) === this.rasterInterruptLine);
    this.frameLine++;
  }

  /**
   * Two HSYNCs into VSYNC the 52-line counter restarts, as on a CPC. The
   * interrupt that can come with it is one of the 52-line interrupts, so it is
   * held back too while a raster interrupt line is set (cpctech, "Interrupts in
   * the CPC+").
   */
  onVSyncResync(): void {
    this.interruptRequested = false;
    super.onVSyncResync();
    this.takeRasterRequest(this.countsLinesForInterrupt && this.interruptRequested);
  }

  /** Add a new raster interrupt, if there is one, to what is already waiting. */
  private takeRasterRequest(requested: boolean): void {
    if (requested) this.rasterInterruptPending = true;
    this.updateInterruptLine();
  }

  /**
   * Adjust a CRTC scanline's display address for the Plus soft-scroll + split
   * screen. Returns the (possibly modified) line for the GA renderer to use.
   * No-op when locked or when neither feature is active.
   *
   * Soft scroll: hardware offsets the RA-derived component of the *byte*
   * address (adds `scrollLines << 11`, letting the carry ripple naturally into
   * higher bits) — not the CRTC's MA. MA's bits 10-11 never reach the byte
   * address at all (gate-array.ts masks them out via `ma & 0x3000` /
   * `ma & 0x3FF`), so an offset added there is silently dropped for
   * scrollLines=1 and wraps into the wrong 16K RAM bank for scrollLines>=2. The
   * actual offset is cached in `scrollAddressOffset` and applied in
   * `videoAddress`, after the byte address is computed. Horizontal scroll
   * and the border extend act on the pixels, not the address (pixelDelay /
   * leftBorderMask); a coarse step is the CRTC's R12/R13 by a character.
   *
   * Split screen: from `splitLine` onward the display base becomes `splitStartAddress`,
   * after which the address follows the CRTC's own progression. We reproduce
   * that by offsetting `splitStartAddress` by the CRTC's natural `maRow` delta since
   * the split line — so the address advances one char-row per (R9+1) scanlines
   * exactly as the CRTC does, with no assumption about the row height. The soft
   * scroll acts on the whole screen, below the split too ("Arnold V"
   * specification, sections 2.3 and 2.5).
   */
  applyScrollAndSplit(line: CrtcLine): CrtcLine {
    this.scrollAddressOffset = this.locked ? 0 : this.scrollLines << 11;
    if (this.locked) return line;
    let maRow = line.maRow;
    if (this.splitLine > 0 && this.frameLine > this.splitLine) {
      // Capture the CRTC's address at the split line, then track its delta so
      // the split region follows the same per-character-row advancement.
      if (this.frameLine === this.splitLine + 1) this.splitCrtcAddress = line.maRow;
      maRow = (this.splitStartAddress + line.maRow - this.splitCrtcAddress) & 0x3FFF;
    }
    if (maRow === line.maRow) return line;
    return { ...line, maRow };
  }

  /** Vertical soft scroll applies to the byte address after MA/RA decode,
   *  not to MA itself — see `applyScrollAndSplit`. */
  protected videoAddress(addr: number): number {
    return this.scrollAddressOffset === 0 ? addr : (addr + this.scrollAddressOffset) & 0xFFFF;
  }

  /**
   * Composite the 16 hardware sprites onto the framebuffer for one scanline.
   * Sprites are drawn lowest-priority-first so sprite 0 wins on top. A sprite
   * pixel of 0 is transparent and does not overwrite. Sprite colours come
   * from `asicPalette[17..31]` (pen value 1–15 maps to index 16 + value).
   *
   * Coordinate convention (Arnold V): sprite (X, Y) is in mode-2 pixels with
   * the origin at the top-left of the *active* display area, so it maps to the
   * framebuffer at (CPC_BORDER_LEFT + X, CPC_BORDER_TOP + Y). X is a signed
   * 16-bit value, Y likewise.
   *
   * No-op when locked.
   */
  drawSprites(px: Uint32Array, bufferY: number): void {
    if (!this.drawing || this.locked) return;
    const page = this.registerPage;
    const pal = this.asicPalette;
    for (let id = SPRITE_COUNT - 1; id >= 0; id--) {
      const attrBase = ASIC_SPRITE_ATTRS_OFFSET + (id << 3);
      const xLo = page[attrBase];
      const xHi = page[attrBase + 1];
      const yLo = page[attrBase + 2];
      const yHi = page[attrBase + 3];
      const mag = page[attrBase + 4];

      const xMult = magToMultiplier((mag >>> 2) & 0x03);
      const yMult = magToMultiplier(mag & 0x03);
      if (xMult === 0 || yMult === 0) continue;      // %00 on either axis = hidden

      // Sign-extend X from its real 10-bit register (Y: 9-bit), then place
      // relative to the active area's top-left corner. Sign-extending the
      // full 16 bits instead would treat the unused high bits (garbage from
      // whatever xHi/yHi happen to hold) as part of the coordinate rather
      // than ignoring them as real hardware does.
      const x = CPC_BORDER_LEFT + (((xHi << 8) | xLo) << 22 >> 22);
      const y = CPC_BORDER_TOP + (((yHi << 8) | yLo) << 23 >> 23);

      const spriteW = SPRITE_NATIVE * xMult;
      const spriteH = SPRITE_NATIVE * yMult;

      // Cull sprites that don't touch this scanline.
      if (bufferY < y || bufferY >= y + spriteH) continue;
      const srcRow = ((bufferY - y) / yMult) | 0;
      if (srcRow < 0 || srcRow >= SPRITE_NATIVE) continue;

      const rowBase = ASIC_SPRITE_PIXELS_OFFSET + (id << 8) + (srcRow << 4);
      for (let dx = 0; dx < spriteW; dx++) {
        const srcX = (dx / xMult) | 0;
        const pen = page[rowBase + srcX] & 0x0F;
        if (pen === 0) continue;                     // transparent — keep underlying pixel
        const bufferX = x + dx;
        if (bufferX < 0 || bufferX >= CPC_SCREEN_WIDTH) continue;
        const idx = bufferY * CPC_SCREEN_WIDTH + bufferX;
        // bufferX is already in range, so this only guards bufferY (there is no
        // separate height check). >= px.length rejects out-of-range rows while
        // still allowing the final valid scanline.
        if (idx < 0 || idx >= px.length) continue;
        px[idx] = pal[16 + pen];
      }
    }
  }

  // ── Snapshot restore ──────────────────────────────────────────────────

  /** Restore ASIC state from a snapshot — extends the GA's restoreState. */
  restoreCoreState(locked: boolean, registerPage: ArrayLike<number>,
                   asicPalette: ArrayLike<number>): void {
    this.locked = locked;
    this.unlockKeyPosition = 0;
    this.asicPageVisible = false;
    for (let i = 0; i < this.registerPage.length; i++) {
      this.registerPage[i] = registerPage[i] & 0xFF;
    }
    this.syncAnalogue();                     // the sticks are live, not saved state
    for (let i = 0; i < this.asicPalette.length; i++) {
      this.asicPalette[i] = asicPalette[i] >>> 0;
    }
    // Re-derive scroll/split/raster state from the restored register page.
    this.rasterInterruptLine = this.registerPage[ASIC_RASTER_IRQ_OFFSET] & 0xFF;
    this.splitLine = this.registerPage[ASIC_SPLIT_SCANLINE_OFFSET] & 0xFF;
    this.splitStartAddress =
      ((this.registerPage[ASIC_SPLIT_ADDR_HI_OFFSET] & 0x3F) << 8) |
      this.registerPage[ASIC_SPLIT_ADDR_LO_OFFSET];
    const sc = this.registerPage[ASIC_SCROLL_OFFSET];
    this.leftBorderExtended = (sc & 0x80) !== 0;
    this.scrollLines = (sc >>> 4) & 0x07;
    this.scrollPixels = sc & 0x0F;
    this.interruptVectorBase = this.registerPage[ASIC_VECTOR_OFFSET] & 0xF8;
    this.dmaAutoClear = (this.registerPage[ASIC_VECTOR_OFFSET] & 0x01) === 0;
    this.frameLine = 0;
    // Restore DMA channel state from the register page.
    for (let c = 0; c < 3; c++) {
      const base = ASIC_DMA_CHAN_OFFSET + (c << 2);
      const src = this.registerPage[base] | (this.registerPage[base + 1] << 8);
      this.dma[c].source = src;
      this.dma[c].pausePrescaler = this.registerPage[base + 2];
    }
    this.rasterAcknowledged = (this.registerPage[ASIC_DMA_DCSR_OFFSET] & DCSR_RASTER) !== 0;
    this.updateInterruptLine();
  }

  /** Snapshot helper: a copy of the register page with each channel's source
   *  address and prescaler where they are written, which the CPU cannot read. */
  captureRegisterPage(): Uint8Array {
    const page = this.registerPage.slice();
    this.dma.forEach((ch, c) => {
      page.set([ch.source & 0xFF, ch.source >>> 8, ch.pausePrescaler], ASIC_DMA_CHAN_OFFSET + (c << 2));
    });
    return page;
  }

  /**
   * Snapshot helper: capture the dynamic DMA channel state that isn't stored
   * in the register page (pauseLeft, loopCounter, loopStart, enabled,
   * interruptPending). Returns 27 bytes: 7 for each channel, then 2 more for each
   * with the high parts of the pause (up to 4095 × 256 ticks) and the loop
   * counter (12 bits), which older snapshots leave out.
   */
  captureDmaState(): Uint8Array {
    const out = new Uint8Array(ASIC_DMA_STATE_BYTES);
    for (let c = 0; c < 3; c++) {
      const ch = this.dma[c];
      const base = c * 7;
      out[base] = ch.pauseLeft & 0xFF;
      out[base + 1] = (ch.pauseLeft >>> 8) & 0xFF;
      out[base + 2] = ch.loopCounter & 0xFF;
      out[base + 3] = ch.loopStart & 0xFF;
      out[base + 4] = (ch.loopStart >>> 8) & 0xFF;
      out[base + 5] = ch.enabled ? 1 : 0;
      out[base + 6] = ch.interruptPending ? 1 : 0;
      const more = 21 + c * 2;
      out[more] = (ch.pauseLeft >>> 16) & 0xFF;
      out[more + 1] = ch.loopCounter >>> 8;
    }
    return out;
  }

  /** Snapshot helper: restore the dynamic DMA state from a `captureDmaState`
   *  byte array, or the first 21 bytes of one. Complements `restoreCoreState` —
   *  call after it. */
  restoreDmaState(state: ArrayLike<number>): void {
    for (let c = 0; c < 3; c++) {
      const base = c * 7;
      const ch = this.dma[c];
      const more = 21 + c * 2;
      ch.pauseLeft = state[base] | ((state[base + 1] || 0) << 8) | ((state[more] || 0) << 16);
      ch.loopCounter = state[base + 2] | ((state[more + 1] || 0) << 8);
      ch.loopStart = state[base + 3] | ((state[base + 4] || 0) << 8);
      ch.enabled = state[base + 5] !== 0;
      ch.interruptPending = state[base + 6] !== 0;
    }
    this.updateInterruptLine();
  }

  reset(): void {
    super.reset();
    this.locked = true;
    this.unlockKeyPosition = 0;
    this.asicPageVisible = false;
    this.registerPage.fill(0);
    this.registerPage[ASIC_VECTOR_OFFSET] = IVR_RESET;
    this.syncAnalogue();
    // GateArray.reset() sets every pen to hardware colour 0 directly (not via
    // FN_COLOUR, so onPenColourChanged never fires) — mirror that baseline
    // here instead of filling with literal black. Colour 0 is a mid-grey on
    // real hardware, and alpha=0 (the old fill(0)) rendered as transparent,
    // which is exactly why unlocked-but-uncoloured Plus screens came out
    // blank (see writePaletteReg's comment on forced-opaque alpha).
    this.asicPalette.fill(CPC_PALETTES.basic[0]);
    this.rasterInterruptLine = 0;
    this.splitLine = 0;
    this.splitStartAddress = 0;
    this.scrollPixels = 0;
    this.scrollLines = 0;
    this.leftBorderExtended = false;
    this.interruptVectorBase = IVR_RESET & 0xF8;
    this.dmaAutoClear = false;
    this.frameLine = 0;
    this.scrollAddressOffset = 0;
    for (const ch of this.dma) {
      ch.source = 0;
      ch.pausePrescaler = 0;
      ch.pauseLeft = 0;
      ch.loopCounter = 0;
      ch.loopStart = 0;
      ch.enabled = false;
      ch.interruptPending = false;
    }
    this.rasterInterruptPending = false;
    this.rasterAcknowledged = false;
  }
}

/** Re-export so callers don't need to know the FN_RMR bit pattern. */
export { FN_RMR };
