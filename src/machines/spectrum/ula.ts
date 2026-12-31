/**
 * ZX Spectrum ULA (Uncommitted Logic Array).
 *
 * Handles:
 * - Screen rendering (256x192 bitmap + attributes -> 320x256 RGBA with border)
 * - Border color (port 0xFE bits 0-2)
 * - Beeper output (port 0xFE bit 4)
 * - Keyboard reading (port 0xFE, address lines select half-rows)
 * - The ULAplus 64-colour palette, when one is fitted and on (see ulaplus.ts)
 */

import { ARTIST_PALETTES } from '@/machines/spectrum/artist-palettes.ts';

/** The key-matrix source the ULA reads on a port-0xFE `IN`. A real ULA drives
 *  the address lines and reads back the selected half-rows — it doesn't know
 *  about a "keyboard object". `SpectrumKeyboard` satisfies this structurally. */
export interface KeyMatrixSource {
  readHalfRows(addrHigh: number): number;
}

/** Normalised speaker level indexed by (EAR << 1) | MIC, from the ULA pin 28
 *  voltages measured on an Issue 2 board (0.39 / 0.73 / 3.66 / 3.79 V) mapped
 *  onto 0..1. The Issue 3 figures (0.34 / 0.66 / 3.56 / 3.70 V) normalise to
 *  within half a percent of these. */
const ULA_SPEAKER_LEVEL = new Float64Array([
  0,
  (0.73 - 0.39) / (3.79 - 0.39),
  (3.66 - 0.39) / (3.79 - 0.39),
  1,
]);

/**
 * Which port-0xFE output bits pull the ULA's EAR pin (28) above the ~0.7 V
 * threshold that input bit 6 reads, with no tape signal. Measured pin voltages
 * (comp.sys.sinclair FAQ / WoS 48K reference, Pera Putnik's measurements):
 *
 *   OUT bit 4  bit 3 | Issue 2  V    | Issue 3  V
 *         1      1   |   1    3.79   |   1    3.70
 *         1      0   |   1    3.66   |   1    3.56
 *         0      1   |   1    0.73   |   0    0.66
 *         0      0   |   0    0.39   |   0    0.34
 *
 * So bit 6 follows bit 4 OR bit 3 on an Issue 2 board and bit 4 alone on an
 * Issue 3. The 128K and +2 behave as Issue 3. The +2A/+3 gate array shows no
 * dependence on what was written at all: bit 6 reads 0 with no signal (WoS 128K
 * reference). The value is a mask over the written byte.
 */
export type EarFeedback = 'issue2' | 'issue3' | 'none';
const EAR_FEEDBACK_MASK: Record<EarFeedback, number> = { issue2: 0x18, issue3: 0x10, none: 0x00 };

// ── Display geometry ────────────────────────────────────────────────────
/** Active display width in pixels. */
export const DISPLAY_WIDTH = 256;
/** Active display height in pixels. */
export const DISPLAY_HEIGHT = 192;
/** Character cells across the display (DISPLAY_WIDTH / 8). */
export const DISPLAY_COLS = 32;
/** Character cell rows down the display (DISPLAY_HEIGHT / 8). */
export const DISPLAY_ROWS = 24;

/**
 * ZX Spectrum peculiar bitmap row address for display line y (0–191).
 * The address encodes the character row in bits 11–8, the pixel row within
 * the character in bits 10–8, and the third of the screen in bits 13–12.
 */
export function vramBitmapAddr(y: number): number {
  return 0x4000 | ((y & 0xC0) << 5) | ((y & 0x07) << 8) | ((y & 0x38) << 2);
}

/** Attribute byte address for display line y (0–191) and character column col (0–31). */
export function vramAttrAddr(y: number, col: number): number {
  return 0x5800 + ((y >> 3) << 5) + col;
}

// 16-color palettes: normal (0-7) and bright (8-15), ABGR uint32

export type ColorMap = 'basic' | 'measured' | 'vivid' | keyof typeof ARTIST_PALETTES;

/** Basic palette — idealized 0xCD/0xFF values used by most emulators */
const PALETTE_BASIC: Uint32Array = new Uint32Array([
  0xFF000000, 0xFFCD0000, 0xFF0000CD, 0xFFCD00CD, // black, blue, red, magenta
  0xFF00CD00, 0xFFCDCD00, 0xFF00CDCD, 0xFFCDCDCD, // green, cyan, yellow, white
  0xFF000000, 0xFFFF0000, 0xFF0000FF, 0xFFFF00FF, // bright: black, blue, red, magenta
  0xFF00FF00, 0xFFFFFF00, 0xFF00FFFF, 0xFFFFFFFF, // bright: green, cyan, yellow, white
]);

/** Measured palette — derived from ULA resistor network (470Ω/220Ω into 75Ω load).
 *  Normal ≈ 75% of bright, giving more visible separation between BRIGHT and non-BRIGHT. */
const PALETTE_MEASURED: Uint32Array = new Uint32Array([
  0xFF000000, 0xFFBF0000, 0xFF0000BF, 0xFFBF00BF, // black, blue, red, magenta
  0xFF00BF00, 0xFFBFBF00, 0xFF00BFBF, 0xFFBFBFBF, // green, cyan, yellow, white
  0xFF000000, 0xFFFF0000, 0xFF0000FF, 0xFFFF00FF, // bright: black, blue, red, magenta
  0xFF00FF00, 0xFFFFFF00, 0xFF00FFFF, 0xFFFFFFFF, // bright: green, cyan, yellow, white
]);

/** Vivid palette — wider normal/bright gap (0xAA/0xFF ≈ 67%) designed for CRT
 *  shader modes where scanlines and masks compress the visible dynamic range. */
const PALETTE_VIVID: Uint32Array = new Uint32Array([
  0xFF000000, 0xFFAA0000, 0xFF0000AA, 0xFFAA00AA, // black, blue, red, magenta
  0xFF00AA00, 0xFFAAAA00, 0xFF00AAAA, 0xFFAAAAAA, // green, cyan, yellow, white
  0xFF000000, 0xFFFF0000, 0xFF0000FF, 0xFFFF00FF, // bright: black, blue, red, magenta
  0xFF00FF00, 0xFFFFFF00, 0xFF00FFFF, 0xFFFFFFFF, // bright: green, cyan, yellow, white
]);

export const PALETTES: Record<ColorMap, Uint32Array> = {
  basic: PALETTE_BASIC,
  measured: PALETTE_MEASURED,
  vivid: PALETTE_VIVID,
  ...ARTIST_PALETTES,
};

export type BorderMode = 0 | 1 | 2; // 0=none, 1=small, 2=normal

/** Default screen dimensions including border */
export const SCREEN_WIDTH = DISPLAY_WIDTH + 48 * 2;    // 352
export const SCREEN_HEIGHT = DISPLAY_HEIGHT + 48 * 2;  // 288

/** Border pixel sizes for each mode.
 *  The real Spectrum has ~48px visible border on all sides (24T horizontal,
 *  48 scanlines vertical).  Mode 2 ("normal") uses 48px to show the full
 *  visible border area including border effects. */
const BORDER_PIXELS: Record<BorderMode, number> = { 0: 0, 1: 24, 2: 48 };

export class ULA {
  /** RGBA pixel buffer */
  pixels: Uint8Array;
  private pixels32: Uint32Array;

  /** Border dimensions */
  borderLeft = 48;
  borderTop = 48;
  screenWidth = SCREEN_WIDTH;
  screenHeight = SCREEN_HEIGHT;

  /** Border color (0-7) */
  borderColor = 0;

  /** Beeper state (bit 4 of port 0xFE) */
  beeperBit = 0;

  /** MIC state (bit 3 of port 0xFE) — the tape SAVE output. Real hardware
   *  drives the speaker from both this and beeperBit through their own
   *  resistor paths; see getAudioLevel. */
  micBit = 0;

  /** Whether the MIC line is heard in the speaker mix. Real hardware leaks it
   *  faintly, but software that pulses MIC as a sync/trigger output (the
   *  SpecDrum's clock) then ticks audibly, so it is off by default and there is
   *  no user setting for it. */
  micAudible = false;

  /** The last byte written to port 0xFE (snapshots record it). */
  lastOut = 0;

  /** Port-0xFE output bits that feed back onto input bit 6 (see EarFeedback). */
  private earFeedbackMask = EAR_FEEDBACK_MASK.issue3;

  /** Input bit 6 as the last OUT left it with no tape signal: precomputed on
   *  write so the port read stays a single select. */
  private earOutBit = 0;

  /** Tape EAR bit (0 or 1), set by the tape player */
  tapeEarBit = 0;

  /** Whether tape playback is active (overrides beeper feedback on bit 6) */
  tapeActive = false;

  /** Flash counter (toggles every 16 frames) */
  flashCounter = 0;
  flashState = false;

  /** Active color palette */
  palette: Uint32Array = PALETTE_BASIC;

  /** The ULAplus palette (64 ABGR words) while its palette mode is on, else
   *  null. The array is the chip's own, so an entry written mid-frame shows
   *  from the beam position on (the port handler flushes the beam first). */
  plus: Uint32Array | null = null;

  /** Hardware multicolour (Pentagon 1024, EFF7 bit 5): every bitmap byte has
   *  its own attribute, 0x2000 above it in the displayed bank (0x6000-0x77FF
   *  for a bitmap at 0x4000-0x57FF), instead of one per 8x8 cell. */
  attrPerByte = false;

  /** Timex SCLD video (TC2048): the ULA draws the screen mode of port 0xFF
   *  instead of the plain Spectrum screen. See scld.ts for the modes. Off on
   *  every other model, which keep the unchanged paths below. */
  timexEnabled = false;
  /** Port 0xFF bits 0-2: the screen mode. */
  timexMode = 0;
  /** Port 0xFF bits 3-5: the hi-res ink (the paper is its complement). */
  hiResInk = 0;
  /** Buffer pixels per logical (256-mode) pixel across: 1, or 2 while the
   *  picture is hi-res (512 wide). The beam, the border and the cells are all
   *  addressed in logical pixels; only the buffer is scaled. */
  xScale: 1 | 2 = 1;
  /** Picture width in logical pixels (the border-size setting changes it);
   *  `screenWidth` is this times `xScale`. */
  logicalWidth = SCREEN_WIDTH;
  /** Whether a hi-res cell was drawn since the frame began. */
  private hiResUsed = false;
  /** Called when `xScale` changes the buffer's size, after the new buffer is
   *  in place, so the display can be resized to it. */
  onGeometryChange: (() => void) | null = null;

  /** Reference to the key matrix for port reads */
  keyboard: KeyMatrixSource;

  constructor(keyboard: KeyMatrixSource) {
    this.pixels = new Uint8Array(this.screenWidth * this.screenHeight * 4);
    this.pixels32 = new Uint32Array(this.pixels.buffer);
    this.keyboard = keyboard;
  }

  setBorderMode(mode: BorderMode): void {
    const b = BORDER_PIXELS[mode];
    if (b === this.borderLeft) return;
    this.borderLeft = b;
    this.borderTop = b;
    this.logicalWidth = DISPLAY_WIDTH + b * 2;
    this.screenWidth = this.logicalWidth * this.xScale;
    this.screenHeight = DISPLAY_HEIGHT + b * 2;
    this.pixels = new Uint8Array(this.screenWidth * this.screenHeight * 4);
    this.pixels32 = new Uint32Array(this.pixels.buffer);
  }

  /** True while the Timex hi-res (512x192) modes are selected. */
  get isHiRes(): boolean { return this.timexEnabled && (this.timexMode & 4) !== 0; }

  /** The border colour index now in force: the paper of the hi-res colour pair
   *  (bright) in hi-res mode, else the port 0xFE border colour. */
  get effectiveBorder(): number {
    return this.isHiRes ? (7 - this.hiResInk) + 8 : this.borderColor;
  }

  /**
   * The colour a border or hi-res index (0-7 the port 0xFE colours, 8-15 the
   * bright hi-res ones) is drawn in. Under the ULAplus palette the border is CLUT
   * 0's paper, entry 8 + n, and the hi-res colours are entries 24-31.
   */
  borderRGBA(index: number): number {
    const plus = this.plus;
    if (plus === null) return this.palette[index];
    return plus[index < 8 ? 8 + index : 16 + index];
  }

  /** Follow a write to port 0xFF (the caller has flushed the beam). */
  setTimexVideo(dec: number): void {
    this.timexMode = dec & 7;
    this.hiResInk = (dec >> 3) & 7;
  }

  /** Make the buffer `scale` buffer pixels per logical pixel across. Widening
   *  keeps what is drawn (each pixel doubled); narrowing starts a blank buffer,
   *  and is only done where the frame about to be drawn replaces it all. */
  private setXScale(scale: 1 | 2, keep: boolean): void {
    if (scale === this.xScale) return;
    const oldWidth = this.screenWidth;
    const old = this.pixels32;
    this.xScale = scale;
    this.screenWidth = this.logicalWidth * scale;
    this.pixels = new Uint8Array(this.screenWidth * this.screenHeight * 4);
    this.pixels32 = new Uint32Array(this.pixels.buffer);
    if (keep && scale === 2) {
      for (let y = 0; y < this.screenHeight; y++) {
        const from = y * oldWidth;
        const to = y * this.screenWidth;
        for (let x = 0; x < oldWidth; x++) {
          const rgba = old[from + x];
          this.pixels32[to + 2 * x] = rgba;
          this.pixels32[to + 2 * x + 1] = rgba;
        }
      }
    }
    this.onGeometryChange?.();
  }

  /** Called as each frame begins. The buffer is 512 wide only for a frame that
   *  has hi-res in it: one that did not (and does not start in hi-res) goes
   *  back to the normal width. */
  beginFrame(): void {
    if (!this.timexEnabled) return;
    if (this.xScale === 2 && !this.hiResUsed && !this.isHiRes) this.setXScale(1, false);
    this.hiResUsed = false;
  }

  reset(): void {
    // Real hardware powers up with the border latch at 0 (black); the 48K ROM
    // writes 7 (white) during its early init. Don't pre-load 7 here — that
    // hides the genuine boot flash and masks bugs where ROM init is bypassed.
    this.borderColor = 0;
    this.beeperBit = 0;
    this.micBit = 0;
    this.lastOut = 0;
    this.earOutBit = 0;
    this.tapeEarBit = 0;
    this.tapeActive = false;
    this.flashCounter = 0;
    this.flashState = false;
    if (this.timexEnabled) {
      this.setTimexVideo(0);
      this.hiResUsed = false;
      this.setXScale(1, false);
    }
    this.pixels.fill(0);
  }

  /**
   * Write to port 0xFE.
   * Bits 0-2: border color
   * Bit 3: MIC (tape SAVE output — also audible, see getAudioLevel)
   * Bit 4: EAR (beeper)
   */
  writePort(val: number): void {
    this.lastOut = val & 0xFF;
    this.borderColor = val & 0x07;
    this.micBit = (val >> 3) & 1;
    this.beeperBit = (val >> 4) & 1;
    this.earOutBit = (val & this.earFeedbackMask) !== 0 ? 1 : 0;
  }

  /** Select the board's EAR/MIC feedback network (see EarFeedback). Takes effect
   *  at once: bit 6 is recomputed from the last byte written. */
  setEarFeedback(mode: EarFeedback): void {
    this.earFeedbackMask = EAR_FEEDBACK_MASK[mode];
    this.earOutBit = (this.lastOut & this.earFeedbackMask) !== 0 ? 1 : 0;
  }

  /**
   * Read port 0xFE. Returns keyboard data in bits 0-4.
   * Bit 5 = always 1 (not connected on 48K hardware).
   * Bit 6 = EAR input: the tape signal while one plays, otherwise the
   *         board's feedback from the last OUT (see EarFeedback / setEarFeedback).
   * Bit 7 = 1 (unused, always set).
   *
   * The analogue decay of the pin after bit 4 falls (≈180–2800 T depending on
   * how long it was high) is not modelled: bit 6 follows the write at once.
   */
  readPort(highByte: number): number {
    const ear = this.tapeActive ? this.tapeEarBit : this.earOutBit;
    return this.keyboard.readHalfRows(highByte) | 0xA0 | (ear << 6);
  }

  /**
   * Get the speaker level (0..1) for audio output.
   * During tape playback (with sound enabled), this is the tape signal;
   * otherwise it's the ULA's analogue EAR/MIC mix. The ULA drives the
   * speaker from bit 4 (EAR) and bit 3 (MIC) through different resistor
   * paths, so the pin voltage is a weighted sum rather than an OR — Issue 2
   * measurements: none 0.39V, MIC 0.73V, EAR 3.66V, both 3.79V. The 48K ROM
   * BEEPER holds MIC=1 and toggles only EAR, so an OR would be a constant 1
   * (silence); MIC-only output (SAVE) is audible but quiet.
   */
  getAudioLevel(tapeSoundEnabled: boolean): number {
    if (this.tapeActive && tapeSoundEnabled) return this.tapeEarBit;
    return ULA_SPEAKER_LEVEL[(this.beeperBit << 1) | (this.micAudible ? this.micBit : 0)];
  }

  /**
   * Decode attribute byte into ink/paper RGBA values (with flash applied).
   * Returns [inkRGBA, paperRGBA] as a two-element tuple.
   */
  private decodeAttr(attr: number): [number, number] {
    const plus = this.plus;
    if (plus !== null) {
      // FLASH and BRIGHT pick the CLUT; FLASH no longer flashes.
      const clut = (attr >> 6) << 4;
      return [plus[clut + (attr & 7)], plus[clut + 8 + ((attr >> 3) & 7)]];
    }
    const bright = (attr & 0x40) ? 8 : 0;
    let ink = (attr & 0x07) + bright;
    let paper = ((attr >> 3) & 0x07) + bright;
    if ((attr & 0x80) && this.flashState) {
      const tmp = ink; ink = paper; paper = tmp;
    }
    return [this.palette[ink], this.palette[paper]];
  }

  /**
   * Render the full screen (border + display area) from memory.
   * Called once per frame (non-sub-frame path).
   */
  renderFrame(memory: Uint8Array, vramOffset = 0): void {
    // Increment flash
    this.flashCounter++;
    if (this.flashCounter >= 16) {
      this.flashCounter = 0;
      this.flashState = !this.flashState;
    }

    if (this.timexEnabled) {
      this.renderFrameTimex(memory, vramOffset);
      return;
    }

    // Fill entire buffer with border
    this.pixels32.fill(this.borderRGBA(this.borderColor));

    // Render display area
    for (let y = 0; y < DISPLAY_HEIGHT; y++) {
      const screenY = y + this.borderTop;
      const bitmapAddr = vramBitmapAddr(y) - vramOffset;
      const attrBase = this.attrPerByte ? bitmapAddr + 0x2000 : vramAttrAddr(y, 0) - vramOffset;

      for (let col = 0; col < DISPLAY_COLS; col++) {
        const byteVal = memory[bitmapAddr + col];
        const [inkRGBA, paperRGBA] = this.decodeAttr(memory[attrBase + col]);

        const px = this.borderLeft + (col << 3);
        const baseIdx = screenY * this.screenWidth + px;

        for (let bit = 7; bit >= 0; bit--) {
          this.pixels32[baseIdx + (7 - bit)] =
            (byteVal & (1 << bit)) ? inkRGBA : paperRGBA;
        }
      }
    }
  }

  /**
   * Blank matched character cells to paper color in the rendered framebuffer.
   * Called after renderFrame when TEXT mode is active. Supports any cell size
   * (8×8 standard, 5×8 CP/M Plus, 4×8 Tasword, …); attributes are still sampled
   * from the byte-aligned 32×24 attribute file at `vramOffset + 0x5800`.
   */
  blankCells(
    memory: Uint8Array, mask: boolean[], vramOffset = 0,
    cellWidth = 8, cellHeight = 8, cols = DISPLAY_COLS, rows = DISPLAY_ROWS,
    xOffset = 0, yOffset = 0,
  ): void {
    const screenW = this.screenWidth;
    for (let row = 0; row < rows; row++) {
      const pixelY = row * cellHeight + yOffset;
      const attrRow = Math.min(23, Math.max(0, pixelY >> 3));
      for (let col = 0; col < cols; col++) {
        if (!mask[row * cols + col]) continue;

        const startPx = col * cellWidth + xOffset;
        const attrCol = Math.min(31, startPx >> 3);
        // Hi-res has no attributes: its paper is the complement of the hi-res ink, bright.
        const paperRGBA = this.isHiRes
          ? this.borderRGBA((7 - this.hiResInk) + 8)
          : this.decodeAttr(memory[vramAttrAddr(attrRow << 3, attrCol) - vramOffset])[1];

        for (let py = 0; py < cellHeight; py++) {
          const y = pixelY + py;
          if (y < 0 || y >= DISPLAY_HEIGHT) continue;
          const screenY = y + this.borderTop;
          const scale = this.xScale;
          const px = (this.borderLeft + startPx) * scale;
          const baseIdx = screenY * screenW + px;
          for (let x = 0; x < cellWidth; x++) {
            if (startPx + x >= DISPLAY_WIDTH) break;
            for (let k = 0; k < scale; k++) this.pixels32[baseIdx + x * scale + k] = paperRGBA;
          }
        }
      }
    }
  }

  /** Advance flash counter (called once per frame in sub-frame mode). */
  advanceFlash(): void {
    this.flashCounter++;
    if (this.flashCounter >= 16) {
      this.flashCounter = 0;
      this.flashState = !this.flashState;
    }
  }

  /**
   * Render a single 8-pixel character cell on a display scanline.
   * y: display line 0..191, col: character column 0..31.
   */
  renderDisplayCell(y: number, col: number, memory: Uint8Array, vramOffset = 0, screen1 = memory): void {
    if (this.timexEnabled) {
      this.drawTimexCell(y, col, memory, vramOffset, screen1);
      return;
    }
    const screenY = y + this.borderTop;
    const rowStart = screenY * this.screenWidth;

    const bitmapAddr = vramBitmapAddr(y) - vramOffset + col;
    const byteVal = memory[bitmapAddr];
    const attr = this.attrPerByte ? memory[bitmapAddr + 0x2000] : memory[vramAttrAddr(y, col) - vramOffset];
    const [inkRGBA, paperRGBA] = this.decodeAttr(attr);
    const baseIdx = rowStart + this.borderLeft + (col << 3);

    for (let bit = 7; bit >= 0; bit--) {
      this.pixels32[baseIdx + (7 - bit)] =
        (byteVal & (1 << bit)) ? inkRGBA : paperRGBA;
    }
  }

  /** Fill a horizontal segment of a border row with the given colour index
   *  (see borderRGBA). */
  fillBorder(screenY: number, x1: number, x2: number, borderColor: number): void {
    const rgba = this.borderRGBA(borderColor);
    const rowStart = screenY * this.screenWidth;
    const scale = this.xScale;
    for (let x = x1 * scale; x < x2 * scale; x++) {
      this.pixels32[rowStart + x] = rgba;
    }
  }

  /** The whole frame at once, in the screen mode now selected (the low scanline
   *  accuracy path). The buffer takes the width that mode needs. */
  private renderFrameTimex(memory: Uint8Array, vramOffset: number): void {
    this.setXScale(this.isHiRes ? 2 : 1, false);
    this.hiResUsed = this.isHiRes;
    this.pixels32.fill(this.borderRGBA(this.effectiveBorder));
    for (let y = 0; y < DISPLAY_HEIGHT; y++) {
      for (let col = 0; col < DISPLAY_COLS; col++) this.drawTimexCell(y, col, memory, vramOffset);
    }
  }

  /**
   * One 8-pixel character cell on display line `y` in the Timex screen mode.
   * `memory` is the displayed 16K bank, `vramOffset` the address its first byte
   * has in the Z80 map (0x4000). Screen 1 is the same layout 0x2000 higher. In
   * the hi-res modes the cell is two bytes, 16 pixels, in the hi-res colours.
   */
  private drawTimexCell(y: number, col: number, memory: Uint8Array, vramOffset: number, screen1 = memory): void {
    const mode = this.timexMode;
    const bitmap = vramBitmapAddr(y) - vramOffset + col;     // this cell's byte in screen 0
    const second = (mode & 1) !== 0 ? 0x2000 : 0;            // bit 0 picks screen 1
    const attr = vramAttrAddr(y, col) - vramOffset;           // its 8x8 attribute in screen 0
    const selected = second ? screen1 : memory;

    if ((mode & 4) === 0) {
      const data = selected[bitmap + second];
      // Bit 1: the attribute is a byte per bitmap byte, laid out like the bitmap in screen 1.
      const [inkRGBA, paperRGBA] = this.decodeAttr(
        (mode & 2) !== 0 ? screen1[bitmap + 0x2000] : selected[attr + second],
      );
      const scale = this.xScale;
      let idx = (y + this.borderTop) * this.screenWidth + (this.borderLeft + (col << 3)) * scale;
      for (let bit = 7; bit >= 0; bit--) {
        const rgba = (data & (1 << bit)) ? inkRGBA : paperRGBA;
        this.pixels32[idx++] = rgba;
        if (scale === 2) this.pixels32[idx++] = rgba;
      }
      return;
    }

    this.hiResUsed = true;
    if (this.xScale === 1) this.setXScale(2, true);
    const left = selected[bitmap + second];
    let right: number;
    switch (mode) {
      case 4: right = memory[attr]; break;                     // screen 0's attribute byte
      case 5: right = screen1[attr + 0x2000]; break;            // screen 1's attribute byte
      case 6: right = screen1[bitmap + 0x2000]; break;          // screen 1's bitmap byte
      default: right = left; break;                            // 7: the same byte twice
    }
    const inkRGBA = this.borderRGBA(this.hiResInk + 8);
    const paperRGBA = this.borderRGBA((7 - this.hiResInk) + 8);
    let idx = (y + this.borderTop) * this.screenWidth + (this.borderLeft + (col << 3)) * 2;
    for (let bit = 7; bit >= 0; bit--) this.pixels32[idx++] = (left & (1 << bit)) ? inkRGBA : paperRGBA;
    for (let bit = 7; bit >= 0; bit--) this.pixels32[idx++] = (right & (1 << bit)) ? inkRGBA : paperRGBA;
  }
}
