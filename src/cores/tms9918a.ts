/**
 * TMS9918A / TMS9929A Video Display Processor.
 *
 * The video chip of the MSX1, ColecoVision, SG-1000, TI-99/4A — and the Tatung
 * Einstein. It is nothing like the Spectrum ULA or the CPC Gate Array: it owns
 * its own private 16KB VRAM (the CPU never addresses it directly — only through
 * two I/O ports), generates a 256×192 display with a fixed 15-colour palette and
 * hardware sprites, and raises an end-of-active-display interrupt each frame.
 *
 * This core is machine-agnostic: it exposes the two-port CPU interface, the
 * status/interrupt state, and a per-scanline RGBA renderer. The host machine
 * decodes its own I/O addresses onto {@link readData}/{@link writeData}/
 * {@link readStatus}/{@link writeControl}, polls {@link interruptPending}, and
 * drives {@link renderScanline} for the 192 active lines.
 *
 * Modes implemented: Text (40×24), Graphics I, Graphics II, plus sprites.
 * Multicolor mode and exact 5th-sprite/coincidence reporting are approximations.
 *
 * References: TI TMS9918A/TMS9928A/TMS9929A datasheet; Sean Young's
 * "TMS9918.txt"; the standard MSX SCREEN 0/1/2 addressing.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

/** Active display geometry (border is a host/display concern). */
export const VDP_WIDTH = 256;
export const VDP_HEIGHT = 192;

/** Pack 0xRRGGBB into the renderer's ABGR word (matches cores/ula.ts PALETTES
 *  and cpc/constants.ts — 0xAABBGGRR little-endian → R,G,B,A bytes). */
const packRgb = (hex: number): number =>
  ((0xFF000000 | ((hex & 0xFF) << 16) | (hex & 0xFF00) | ((hex >> 16) & 0xFF)) >>> 0);

/**
 * The 15 TMS9918A colours + transparent (index 0). RGB values are the widely
 * used set computed from the chip's luma/chroma voltages — the TMS9928A palette in
 * MAME's tms9928a.cpp (BSD-3-Clause; see THIRD_PARTY.md). Index 0 (transparent) is stored as
 * black but is never drawn directly — a transparent pixel shows the backdrop.
 */
export const TMS9918_PALETTE: Uint32Array = Uint32Array.from([
  0x000000, // 0  transparent (shows backdrop)
  0x000000, // 1  black
  0x21C842, // 2  medium green
  0x5EDC78, // 3  light green
  0x5455ED, // 4  dark blue
  0x7D76FC, // 5  light blue
  0xD4524D, // 6  dark red
  0x42EBF5, // 7  cyan
  0xFC5554, // 8  medium red
  0xFF7978, // 9  light red
  0xD4C154, // 10 dark yellow
  0xE6CE80, // 11 light yellow
  0x21B03B, // 12 dark green
  0xC95BBA, // 13 magenta
  0xCCCCCC, // 14 gray
  0xFFFFFF, // 15 white
].map(packRgb));

/** MSX colour map selection: PAL (TMS9929A, 50Hz — the HX-10's chip) vs NTSC
 *  (TMS9918A, 60Hz). The two differ because the chip derives its colour
 *  subcarrier phase from the field rate. The other two are ZX84's own, with the
 *  feel of the Spectrum's palettes of those names rather than any chip's output. */
export type MsxColorMap = 'pal' | 'ntsc' | 'damieng' | 'magazine';

/** MSX1 (V9938/TMS9918A family) colour tables. `pal` and `ntsc` are RGB approximations of the
 *  chips' output (the exact source of these values is not recorded). Index 0 (transparent) shown as black,
 *  matching {@link TMS9918_PALETTE}. */
export const MSX_PALETTES: Record<MsxColorMap, Uint32Array> = {
  ntsc: Uint32Array.from([
    0x000000, // 0  transparent
    0x000000, // 1  black
    0x21C832, // 2  medium green
    0x5EDC63, // 3  light green
    0x544FFF, // 4  dark blue
    0x806FFF, // 5  light blue
    0xD45247, // 6  dark red
    0x46CDEF, // 7  cyan
    0xFA5E53, // 8  medium red
    0xFF8679, // 9  light red
    0xD1C652, // 10 dark yellow
    0xEADF88, // 11 light yellow
    0x21A133, // 12 dark green
    0xCE68CC, // 13 magenta
    0xCCCCCC, // 14 gray
    0xFFFFFF, // 15 white
  ].map(packRgb)),
  pal: Uint32Array.from([
    0x000000, // 0  transparent
    0x000000, // 1  black
    0x27B84A, // 2  medium green
    0x75CF7E, // 3  light green
    0x5955DE, // 4  dark blue
    0x8077F0, // 5  light blue
    0xB85E51, // 6  dark red
    0x66DBEF, // 7  cyan
    0xDA665A, // 8  medium red
    0xFE8A7E, // 9  light red
    0xB7C354, // 10 dark yellow
    0xD8D18B, // 11 light yellow
    0x218D3C, // 12 dark green
    0xB565B3, // 13 magenta
    0xCCCCCC, // 14 gray
    0xFFFFFF, // 15 white
  ].map(packRgb)),
  // Games use light red for skin, and the two reds under it for shaded skin, brick and bark.
  damieng: Uint32Array.from([
    0x000000, // 0  transparent
    0x000000, // 1  black
    0x00BA48, // 2  medium green
    0x32D86F, // 3  light green
    0x1F5FE8, // 4  dark blue
    0x4484FE, // 5  light blue
    0xBF4E1B, // 6  dark red
    0x6CDAF2, // 7  cyan
    0xEE513B, // 8  medium red
    0xF0A773, // 9  light red
    0xCBA13B, // 10 dark yellow
    0xE7CC86, // 11 light yellow
    0x008F27, // 12 dark green
    0xB34CEF, // 13 magenta
    0xD0CBC4, // 14 gray
    0xFFFFFF, // 15 white
  ].map(packRgb)),
  magazine: Uint32Array.from([
    0x1C121B, // 0  transparent
    0x1C121B, // 1  black
    0x6F9F77, // 2  medium green
    0x86B186, // 3  light green
    0x5474A7, // 4  dark blue
    0x6588BC, // 5  light blue
    0xB06141, // 6  dark red
    0x8DB5CC, // 7  cyan
    0xC96B56, // 8  medium red
    0xCC9A71, // 9  light red
    0xB5973E, // 10 dark yellow
    0xC8B279, // 11 light yellow
    0x548763, // 12 dark green
    0xBF6284, // 13 magenta
    0xB6B1AB, // 14 gray
    0xCED3D9, // 15 white
  ].map(packRgb)),
};

/** Einstein colour map selection — three independently-sourced reference
 *  palettes for the TC-01's TMS9929A (PAL), then two of ZX84's own:
 *   - `mame`     — an idealized RGB table labelled as MAME's (its exact
 *                  source has not been traced to the current MAME code).
 *   - `accurate` — approximated PAL RGB values (identical to {@link MSX_PALETTES}'s `pal` — same
 *                  TMS9929A chip). The most accurate to real hardware.
 *   - `naive`    — the common "bit-shifted" approximation (each colour bit
 *                  expanded to 0x00/0x33/0xCC/0xFF) seen in simpler emulators.
 *   - `damieng` and `magazine` — as in {@link MSX_PALETTES}. */
export type EinsteinColorMap = 'mame' | 'accurate' | 'naive' | 'damieng' | 'magazine';

export const EINSTEIN_PALETTES: Record<EinsteinColorMap, Uint32Array> = {
  mame: Uint32Array.from([
    0x000000, // 0  transparent
    0x000000, // 1  black
    0x00B300, // 2  medium green
    0x00E600, // 3  light green
    0x4D4DFF, // 4  dark blue
    0x8080FF, // 5  light blue
    0xB30000, // 6  dark red
    0x00E6FF, // 7  cyan
    0xE60000, // 8  medium red
    0xFF4D4D, // 9  light red
    0xE6E600, // 10 dark yellow
    0xFFFF66, // 11 light yellow
    0x008000, // 12 dark green
    0xE600E6, // 13 magenta
    0xCCCCCC, // 14 gray
    0xFFFFFF, // 15 white
  ].map(packRgb)),
  accurate: MSX_PALETTES.pal,
  naive: Uint32Array.from([
    0x000000, // 0  transparent
    0x000000, // 1  black
    0x00CC00, // 2  medium green
    0x00FF00, // 3  light green
    0x0000CC, // 4  dark blue
    0x0000FF, // 5  light blue
    0xCC0000, // 6  dark red
    0x00FFFF, // 7  cyan
    0xFF0000, // 8  medium red
    0xFF3333, // 9  light red
    0xCCCC00, // 10 dark yellow
    0xFFFF00, // 11 light yellow
    0x006600, // 12 dark green
    0xFF00FF, // 13 magenta
    0xCCCCCC, // 14 gray
    0xFFFFFF, // 15 white
  ].map(packRgb)),
  damieng: MSX_PALETTES.damieng,
  magazine: MSX_PALETTES.magazine,
};

// Register 1 bits.
const R1_BLANK = 0x40;    // 0 = display blanked to backdrop
const R1_16K = 0x80;      // 1 = 16K RAM chips, 0 = 4K
const R1_IE = 0x20;       // interrupt enable
const R1_M1 = 0x10;       // mode bit 1 (Text)
const R1_M2 = 0x08;       // mode bit 2 (Multicolor)
const R1_SPRITE_SIZE = 0x02; // 0 = 8×8, 1 = 16×16
const R1_SPRITE_MAG = 0x01;  // sprite magnification ×2

// Register 0 bits.
const R0_M3 = 0x02;       // mode bit 3 (Graphics II)

// Status register bits.
const ST_INT = 0x80;      // frame interrupt flag (F)
const ST_5S = 0x40;       // fifth-sprite flag
const ST_COINC = 0x20;    // sprite coincidence flag

const VRAM_SIZE = 0x4000; // 16KB
const VRAM_MASK = 0x3FFF;

export type VdpMode = 'text' | 'graphics1' | 'graphics2' | 'multicolor';

export class Tms9918a {
  /** Private 16KB video RAM. The CPU reaches it only via the data port. */
  readonly vram = new Uint8Array(VRAM_SIZE);

  /** The 8 write-only mode registers (R0–R7). */
  readonly regs = new Uint8Array(8);

  /** Read/write auto-incrementing 14-bit VRAM address. */
  private address = 0;

  /** Control-port write latch: false = expecting first byte. */
  private secondByte = false;
  private firstByte = 0;

  /** Read-ahead buffer for the data port (a data read returns the previous
   *  fetch and prefetches the byte at the new address). */
  private readBuffer = 0;

  /** Status register (F / 5S / coincidence / fifth-sprite number). */
  private status = 0;

  /** Active colour map (ABGR, indexed 0–15). Swappable by display settings. */
  palette: Uint32Array = TMS9918_PALETTE;

  /** The palette with 0 for colour 0, which is see-through and never drawn. */
  get visiblePalette(): number[] { return Array.from(this.palette, (c, i) => (i === 0 ? 0 : c)); }

  /** Per-scanline sprite scratch buffer, reused across renderSprites() calls
   *  to avoid a per-line allocation. Bit 0 = an earlier (lower-numbered,
   *  higher-priority) sprite already drew this pixel; bit 1 = some sprite
   *  has already put an opaque pixel here (see renderSprites). */
  private readonly spriteLine = new Uint8Array(VDP_WIDTH);

  // ── CPU interface ─────────────────────────────────────────────────────

  /** Data-port read (auto-increment, read-ahead buffered). */
  readData(): number {
    const val = this.readBuffer;
    this.readBuffer = this.vram[this.address];
    this.address = (this.address + 1) & VRAM_MASK;
    this.secondByte = false; // any data access resets the control latch
    return val;
  }

  /** Data-port write (auto-increment). */
  writeData(val: number): void {
    val &= 0xFF;
    this.vram[this.address] = val;
    this.readBuffer = val;
    this.address = (this.address + 1) & VRAM_MASK;
    this.secondByte = false;
  }

  /** Status-port read — returns the status register and clears the interrupt
   *  flag and the control-write latch (as the real chip does). */
  readStatus(): number {
    const s = this.status;
    this.status &= ~(ST_INT | ST_5S | ST_COINC) & 0xFF;
    this.secondByte = false;
    return s;
  }

  /**
   * Control-port write. Two bytes: the first is latched; the second's top two
   * bits select the action:
   *   00xxxxxx → set VRAM address for reading (and prefetch)
   *   01xxxxxx → set VRAM address for writing
   *   10000rrr → write the first byte to register rrr
   */
  writeControl(val: number): void {
    val &= 0xFF;
    if (!this.secondByte) {
      this.firstByte = val;
      this.secondByte = true;
      // Real hardware updates the address register's low byte on the first
      // control write already, without waiting for the second byte — a data
      // access sandwiched between the two writes (never sends a second byte)
      // sees the new low byte combined with the previous high byte.
      this.address = ((this.address & ~0xFF) | val) & VRAM_MASK;
      return;
    }
    this.secondByte = false;
    if (val & 0x80) {
      // Register write.
      const reg = val & 0x07;
      if (reg === 1 && ((this.regs[1] ^ this.firstByte) & R1_16K) !== 0) this.swapRamSize();
      this.regs[reg] = this.firstByte;
    } else {
      this.address = (((val & 0x3F) << 8) | this.firstByte) & VRAM_MASK;
      if ((val & 0x40) === 0) {
        // Read setup: prefetch the first byte.
        this.readBuffer = this.vram[this.address];
        this.address = (this.address + 1) & VRAM_MASK;
      }
    }
  }

  /**
   * Register 1 bit 7 was changed. With it clear the VDP addresses 4K chips, which
   * take their address as two halves of six bits where 16K chips take seven, so on
   * a board with 16K chips each address reaches a different cell: bits 6-11 move up
   * one and bit 12 drops to bit 6. `vram` is kept as the VDP sees it, so the whole
   * of it is moved instead, and nothing else has to know.
   */
  private swapRamSize(): void {
    const seen = this.vram.slice();
    const to16K = (this.regs[1] & R1_16K) === 0;
    for (let a = 0; a < VRAM_SIZE; a++) {
      const cell = (a & 0x203F) | ((a & 0x0FC0) << 1) | ((a & 0x1000) >> 6);
      if (to16K) this.vram[cell] = seen[a];
      else this.vram[a] = seen[cell];
    }
  }

  // ── Interrupt ─────────────────────────────────────────────────────────

  /** Assert the frame interrupt flag — call once per frame at the end of the
   *  last active line (line 191), after rendering it. The INT line is (flag AND
   *  interrupt-enable). */
  raiseFrameInterrupt(): void {
    this.status |= ST_INT;
  }

  /** Whether the INT output line is currently asserted. */
  interruptPending(): boolean {
    return (this.status & ST_INT) !== 0 && (this.regs[1] & R1_IE) !== 0;
  }

  // ── Mode / geometry helpers ───────────────────────────────────────────

  mode(): VdpMode {
    const r1 = this.regs[1];
    if (r1 & R1_M1) return 'text';
    if (r1 & R1_M2) return 'multicolor';
    if (this.regs[0] & R0_M3) return 'graphics2';
    return 'graphics1';
  }

  /** True while the display is enabled (R1 BLANK bit set). */
  get displayEnabled(): boolean { return (this.regs[1] & R1_BLANK) !== 0; }

  // ── Debugger view (no side effects, unlike the ports) ─────────────────

  /** The status register as a status read would return it, without clearing it. */
  get statusRegister(): number { return this.status; }
  /** The 14-bit VRAM address the next data access uses. */
  get vramAddress(): number { return this.address; }
  /** The first control byte when the second is still awaited, else null. */
  get controlLatch(): number | null { return this.secondByte ? this.firstByte : null; }
  /** The byte the next data-port read returns. */
  get readAhead(): number { return this.readBuffer; }

  /** Backdrop colour word (R7 low nibble; colour 0 → black). */
  backdrop(): number {
    return this.palette[this.regs[7] & 0x0F];
  }

  // ── Rendering ─────────────────────────────────────────────────────────

  /**
   * Render one active scanline (y = 0..191) as 256 RGBA pixels starting at
   * `rowStart` in `px`. Fills the whole 256-wide span with the backdrop first
   * (so a blanked display, text-mode side margins, and transparent pixels all
   * show through), then draws the mode's pattern data, then overlays sprites.
   */
  renderScanline(px: Uint32Array, rowStart: number, y: number): void {
    const backdrop = this.backdrop();
    px.fill(backdrop, rowStart, rowStart + VDP_WIDTH);
    if (!this.displayEnabled || y < 0 || y >= VDP_HEIGHT) return;

    switch (this.mode()) {
      case 'text': this.renderText(px, rowStart, y); break;
      case 'graphics1': this.renderGraphics1(px, rowStart, y); break;
      case 'graphics2': this.renderGraphics2(px, rowStart, y); break;
      case 'multicolor': this.renderMulticolor(px, rowStart, y); break;
    }

    // Sprites are not displayed in Text mode.
    if (this.mode() !== 'text') this.renderSprites(px, rowStart, y);
  }

  private nameBase(): number { return (this.regs[2] & 0x0F) << 10; }

  /** Text mode: 40×24 monochrome, 6×8 cells, colours from R7. The 240-pixel
   *  active area is centred in the 256-wide line (8px backdrop each side). */
  private renderText(px: Uint32Array, rowStart: number, y: number): void {
    const row = y >> 3;
    const line = y & 7;
    const nameAddr = this.nameBase() + row * 40;
    const patBase = (this.regs[4] & 0x07) << 11;
    const fg = this.palette[(this.regs[7] >> 4) & 0x0F];
    const fgIsTransparent = ((this.regs[7] >> 4) & 0x0F) === 0;
    let x = 8; // left margin
    for (let col = 0; col < 40; col++) {
      const name = this.vram[(nameAddr + col) & VRAM_MASK];
      const bits = this.vram[(patBase + name * 8 + line) & VRAM_MASK];
      for (let b = 0; b < 6; b++) {
        if (bits & (0x80 >> b)) { if (!fgIsTransparent) px[rowStart + x] = fg; }
        // background bit: leave the backdrop already filled.
        x++;
      }
    }
  }

  /** Graphics I: 32×24 cells; 8-pattern colour groups from the colour table. */
  private renderGraphics1(px: Uint32Array, rowStart: number, y: number): void {
    const row = y >> 3;
    const line = y & 7;
    const nameAddr = this.nameBase() + row * 32;
    const patBase = (this.regs[4] & 0x07) << 11;
    const colBase = this.regs[3] << 6;
    let x = 0;
    for (let col = 0; col < 32; col++) {
      const name = this.vram[(nameAddr + col) & VRAM_MASK];
      const bits = this.vram[(patBase + name * 8 + line) & VRAM_MASK];
      const colByte = this.vram[(colBase + (name >> 3)) & VRAM_MASK];
      const fg = colByte >> 4;
      const bg = colByte & 0x0F;
      for (let b = 0; b < 8; b++) {
        const ci = (bits & (0x80 >> b)) ? fg : bg;
        if (ci !== 0) px[rowStart + x] = this.palette[ci];
        x++;
      }
    }
  }

  /** Graphics II: per-cell patterns/colours, three vertical thirds each with
   *  their own 2KB pattern/colour page (selected by R4 bit2 / R3 bit7 bases and
   *  the third offset, masked by the low R4/R3 bits). */
  private renderGraphics2(px: Uint32Array, rowStart: number, y: number): void {
    const row = y >> 3;
    const line = y & 7;
    const nameAddr = this.nameBase() + row * 32;
    const patBase = (this.regs[4] & 0x04) << 11;   // 0x0000 or 0x2000
    const colBase = (this.regs[3] & 0x80) << 6;     // 0x0000 or 0x2000
    const patMask = ((this.regs[4] & 0x03) << 8) | 0xFF;
    const colMask = ((this.regs[3] & 0x7F) << 3) | 0x07;
    const third = (row >> 3) & 3;                    // 0..2
    let x = 0;
    for (let col = 0; col < 32; col++) {
      const name = this.vram[(nameAddr + col) & VRAM_MASK];
      const patternNum = name + (third << 8);        // 0..767
      const bits = this.vram[(patBase + ((patternNum & patMask) << 3) + line) & VRAM_MASK];
      const colByte = this.vram[(colBase + ((patternNum & colMask) << 3) + line) & VRAM_MASK];
      const fg = colByte >> 4;
      const bg = colByte & 0x0F;
      for (let b = 0; b < 8; b++) {
        const ci = (bits & (0x80 >> b)) ? fg : bg;
        if (ci !== 0) px[rowStart + x] = this.palette[ci];
        x++;
      }
    }
  }

  /** Multicolor: 64×48 grid of 4×4 colour blocks. */
  private renderMulticolor(px: Uint32Array, rowStart: number, y: number): void {
    const row = y >> 3;
    const nameAddr = this.nameBase() + row * 32;
    const patBase = (this.regs[4] & 0x07) << 11;
    // Which of the two 4-pixel-tall colour nibbles this scanline uses.
    const half = (y >> 2) & 1;
    let x = 0;
    for (let col = 0; col < 32; col++) {
      const name = this.vram[(nameAddr + col) & VRAM_MASK];
      const seg = (row & 3) * 2 + half;
      const colByte = this.vram[(patBase + name * 8 + seg) & VRAM_MASK];
      const left = colByte >> 4;
      const right = colByte & 0x0F;
      for (let b = 0; b < 4; b++) { if (left !== 0) px[rowStart + x] = this.palette[left]; x++; }
      for (let b = 0; b < 4; b++) { if (right !== 0) px[rowStart + x] = this.palette[right]; x++; }
    }
  }

  /**
   * Overlay sprites on one scanline. Up to 32 sprites, 4 visible per line; the
   * 5th sets the fifth-sprite flag. Size (8/16) and magnification come from R1.
   * `y` is 0..191. Sprite colour 0 is transparent; the early-clock (EC) bit
   * shifts a sprite 32px left.
   *
   * Sprite 0 has display priority over higher-numbered sprites (hardware:
   * lower sprite number wins), and any two opaque sprite pixels overlapping
   * set the coincidence (C) status flag — both tracked per-pixel via
   * {@link spriteLine} since sprites are walked low-to-high but a later,
   * lower-priority sprite must not overwrite an earlier one's pixel.
   */
  private renderSprites(px: Uint32Array, rowStart: number, y: number): void {
    const attrBase = (this.regs[5] & 0x7F) << 7;
    const patBase = (this.regs[6] & 0x07) << 11;
    const size16 = (this.regs[1] & R1_SPRITE_SIZE) !== 0;
    const mag = (this.regs[1] & R1_SPRITE_MAG) !== 0 ? 2 : 1;
    const dim = size16 ? 16 : 8;      // logical pixel size
    const height = dim * mag;         // on-screen size

    const line = this.spriteLine;
    line.fill(0);

    let visible = 0;
    let lastChecked = 31;             // no terminator: all 32 were checked
    for (let s = 0; s < 32; s++) {
      const a = (attrBase + s * 4) & VRAM_MASK;
      let sy = this.vram[a];
      if (sy === 0xD0) { lastChecked = s; break; } // terminator: no more sprites
      // Sprite Y is "one less than the top row"; 0xE0..0xFF wraps above the top.
      sy = (sy + 1) & 0xFF;
      if (sy >= 0xE1) sy -= 256;
      const dy = y - sy;
      if (dy < 0 || dy >= height) continue;

      if (++visible > 4) { this.setFifthSprite(s); return; }

      const sx0 = this.vram[a + 1];
      const patternIdx = this.vram[a + 2];
      const colByte = this.vram[a + 3];
      const ci = colByte & 0x0F;
      const ec = (colByte & 0x80) !== 0 ? -32 : 0;
      // Colour zero suppresses drawing, but still participates in coincidence (TI manual 2.3.2).
      const colour = this.palette[ci];

      const patRow = (dy / mag) | 0;  // 0..dim-1
      // 16×16 sprites are 4 quadrants: pattern index masked to a multiple of 4.
      const baseIdx = size16 ? (patternIdx & 0xFC) : patternIdx;
      const rowBits0 = this.vram[(patBase + baseIdx * 8 + patRow) & VRAM_MASK];
      const rowBits1 = size16 ? this.vram[(patBase + baseIdx * 8 + patRow + 16) & VRAM_MASK] : 0;

      for (let px16 = 0; px16 < dim; px16++) {
        const bitSet = px16 < 8
          ? (rowBits0 & (0x80 >> px16)) !== 0
          : (rowBits1 & (0x80 >> (px16 - 8))) !== 0;
        if (!bitSet) continue;
        for (let m = 0; m < mag; m++) {
          const x = sx0 + ec + px16 * mag + m;
          if (x < 0 || x >= VDP_WIDTH) continue;
          if (line[x] & 0x02) this.status |= ST_COINC;
          line[x] |= 0x02;
          if (ci !== 0 && !(line[x] & 0x01)) {
            px[rowStart + x] = colour;
            line[x] |= 0x01;
          }
        }
      }
    }
    // No fifth sprite on this line: S0 bits 0-4 hold the number of the last
    // sprite checked — the Y=0xD0 terminator, or 31 (TMS9918A data manual;
    // same behaviour seen in openMSX's SpriteChecker). Only while 5S (and, as for 5S, F) is clear.
    if ((this.status & (ST_5S | ST_INT)) === 0) {
      this.status = (this.status & 0xE0) | lastChecked;
    }
  }

  private setFifthSprite(n: number): void {
    // Real hardware only updates 5S while F (frame interrupt flag) is
    // clear — an unread F from the previous frame inhibits fifth-sprite
    // detection until a status read clears it.
    if (this.status & ST_INT) return;
    // Only latch the first over-limit occurrence per frame.
    if ((this.status & ST_5S) === 0) {
      this.status = (this.status & 0xE0) | (n & 0x1F) | ST_5S;
    }
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────

  reset(): void {
    this.vram.fill(0);
    this.regs.fill(0);
    this.address = 0;
    this.secondByte = false;
    this.firstByte = 0;
    this.readBuffer = 0;
    this.status = 0;
  }

  // ── Snapshot state ────────────────────────────────────────────────────
  /** VRAM, the mode registers, the address/latch/read-ahead of the CPU port
   *  and the status register. The palette is a display setting, not state. */
  saveState(w: StateSink): void {
    w.raw(this.vram);
    w.raw(this.regs);
    w.u16(this.address);
    w.bool(this.secondByte);
    w.u8(this.firstByte);
    w.u8(this.readBuffer);
    w.u8(this.status);
  }

  loadState(r: StateSource): void {
    r.rawInto(this.vram);
    r.rawInto(this.regs);
    this.address = r.u16() & VRAM_MASK;
    this.secondByte = r.bool();
    this.firstByte = r.u8();
    this.readBuffer = r.u8();
    this.status = r.u8();
  }
}
