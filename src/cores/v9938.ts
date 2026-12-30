/**
 * Yamaha V9938 MSX-VIDEO processor — the video chip of the Tatung Einstein
 * 256 and every MSX2. It supersedes the TMS9918A: 128KB of main VRAM plus
 * an optional 64KB expansion bank (both private — the CPU reaches them only
 * through four I/O ports), a 512-colour programmable palette, 80-column text and
 * bitmapped graphics modes, and a blitter command engine.
 *
 * The core implements the programmer-visible V9938 display surface: all
 * text/character/bitmap modes, both sprite engines, line and frame
 * interrupts, interlace/page selection, display adjustment, and the command
 * processor including its CPU-transfer handshakes.
 *
 *   - 48-register file (R0–R27 masked per the data book)
 *   - 17-bit VRAM addressing (address latch + R14), read-ahead data port
 *   - palette port (port 2) and indirect register port (port 3 via R17)
 *   - status registers S0–S2 (frame flag, field flag, VR-period flag)
 *   - Text 1 / Text 2 (with the blink colour table) and Graphics 1–3
 *     scanline renderers
 *
 * Commands are charged the cycles they take. The engine catches up at each
 * scanline boundary and whenever the CPU touches the chip, so CE, TR and VRAM
 * are right at the moment they are looked at. The figures are the shortest a
 * command can take: the real chip is slower while it is also fetching a picture
 * and sprites, which is not modelled.
 *
 * Reference: Yamaha V9938 MSX-VIDEO Technical Data Book. The register masks,
 * reset palette, GRAPHIC 7 sprite colours and power-up status values below are
 * hardware data that was cross-checked against MAME's v9938.cpp (BSD-3-Clause);
 * see THIRD_PARTY.md. The data book leaves command timings blank; those come from
 * the openMSX project's published logic-analyser measurements of an NMS 8250
 * (openmsx.org/vdp-vram-timing), as does the length of the HR flag.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

/** Active line width — all modes render into a 512-pixel line (the 256-px
 *  graphic modes double each pixel, the text modes draw 480 px centred). */
export const V9938_WIDTH = 512;
/** Maximum active display height (R9 LN selects 192 or 212 lines). */
export const V9938_HEIGHT = 212;

/** Main video RAM: what a picture can be drawn from (17 address bits). */
const MAIN_SIZE = 0x20000;
const MAIN_MASK = MAIN_SIZE - 1;
/** Total video RAM with the expansion bank fitted: 128KB main + 64KB. */
export const VRAM_SIZE = 0x30000;
/** CPU-port address bits within a 16KB page. */
const ADDR_LATCH_MASK = 0x3FFF;
/** Expansion-memory window base (the second 64KB of the 192KB). */
const EXPANSION_BASE = MAIN_SIZE;

/** Pack 0xRRGGBB into the renderer's ABGR word (matches tms9918a.ts). */
const packRgb = (hex: number): number =>
  ((0xFF000000 | ((hex & 0xFF) << 16) | (hex & 0xFF00) | ((hex >> 16) & 0xFF)) >>> 0);

/** Expand a 3-bit palette component to 8 bits (bit replication). */
const pal3 = (v: number): number => (v << 5) | (v << 2) | (v >> 1);

/** Compose an ABGR pen from 3-bit R/G/B components. */
const penFromRgb = (r: number, g: number, b: number): number =>
  packRgb((pal3(r) << 16) | (pal3(g) << 8) | pal3(b));

/** GRAPHIC 7's fixed GGGRRRBB palette. B0 is B2 & B1. */
const pen256 = (v: number): number => {
  const r = (v >> 2) & 7;
  const g = (v >> 5) & 7;
  const b2 = (v << 1) & 6;
  const b = b2 === 6 ? 7 : b2;
  return penFromRgb(r, g, b);
};

/** In GRAPHIC 7 the sixteen sprite colour codes map to fixed 3-bit [R, G, B]
 *  levels instead of the palette. */
const GRAPHIC7_SPRITE_RGB: readonly (readonly [number, number, number])[] = [
  [0, 0, 0], [0, 0, 2], [3, 0, 0], [3, 0, 2],
  [0, 6, 0], [0, 6, 2], [3, 6, 0], [3, 6, 2],
  [7, 4, 2], [0, 0, 7], [7, 0, 0], [7, 0, 7],
  [0, 7, 0], [0, 7, 7], [7, 7, 0], [7, 7, 7],
];

/** Which bits of control registers R0–R27 exist; the rest are discarded on
 *  write. Each entry is the OR of the register's defined fields (data book
 *  register map), so an undefined bit is simply absent. */
const REG_MASK: readonly number[] = [
  /* R0  */ 0x7E, // DG IE2 IE1 M5 M4 M3 (bit 0 undefined)
  /* R1  */ 0x7B, // BL IE0 M1 M2 SI MAG  (bit 2 undefined)
  /* R2  */ 0x7F, // name table A16-A10
  /* R3  */ 0xFF, // colour table A13-A6
  /* R4  */ 0x3F, // pattern generator A16-A11
  /* R5  */ 0xFF, // sprite attribute A14-A7
  /* R6  */ 0x3F, // sprite pattern A16-A11
  /* R7  */ 0xFF, // text colour / backdrop
  /* R8  */ 0xFB, // MS LP TP CB VR SPD BW (bit 2 undefined)
  /* R9  */ 0xBF, // LN S1 S0 IL EO NT DC (bit 6 undefined)
  /* R10 */ 0x07, // colour table A16-A14
  /* R11 */ 0x03, // sprite attribute A16-A15
  /* R12 */ 0xFF, // blink colours
  /* R13 */ 0xFF, // blink timing
  /* R14 */ 0x07, // VRAM address A16-A14
  /* R15 */ 0x0F, // status register select
  /* R16 */ 0x0F, // palette pointer
  /* R17 */ 0xBF, // indirect register pointer, AII (bit 6 undefined)
  /* R18 */ 0xFF, // display adjust
  /* R19 */ 0xFF, // line interrupt row
  /* R20 */ 0xFF, 0xFF, 0xFF, // colour burst (unused here)
  /* R23 */ 0xFF, // vertical scroll
  /* R24 */ 0x00, // (V9958 only)
  /* R25 */ 0x7F, 0x3F, 0x07, // R25-R27 (V9958 only; forced to zero on write)
];

/** Power-up palette (V9938 Technical Data Book p.148, G-R-B 3-bit). */
const RESET_PALETTE: readonly number[] = [
  0, 0, 0, 0, 0, 0, 6, 1, 1, 7, 3, 3, 1, 1, 7, 3, 2, 7,
  1, 5, 1, 6, 2, 7, 1, 7, 1, 3, 7, 3, 6, 6, 1, 6, 6, 4,
  4, 1, 1, 2, 6, 5, 5, 5, 5, 7, 7, 7,
];

// Register bits.
const R0_IE0 = 0x10;       // line-interrupt enable (phase 2)
const R1_BL = 0x40;        // 0 = display blanked
const R1_IE1 = 0x20;       // frame-interrupt enable
const R9_LN = 0x80;        // 192 / 212 lines
const R45_MXM = 0x40;      // CPU port accesses expansion memory

// Status bits.
const S0_F = 0x80;         // frame (vblank) interrupt flag
const S1_FH = 0x01;        // line interrupt flag (phase 2)
const S2_EO = 0x02;        // odd/even field flag — toggles every frame
const S2_VR = 0x40;        // vertical retrace period flag
const S2_TR = 0x80;        // CPU transfer ready
const S2_BD = 0x10;        // SRCH found border
const S2_CE = 0x01;        // command executing
const S2_HR = 0x20;        // horizontal retrace period flag

/** Length of a scanline in VDP clocks (21.477 MHz). A machine's line starts where
 *  the picture ends, at the right border. */
export const V9938_CYCLES_PER_LINE = 1368;
/** How long HR stays set, from the end of the picture. */
const HR_GRAPHIC = 312;
const HR_TEXT = 404;
/** How long FH stays up with line interrupts off: from the right border of the
 *  matched line to the left border of the next. The data book's horizontal
 *  timing table gives the right border, right erase, sync and left erase as
 *  59 + 27 + 100 + 102 clocks, with an 87-clock right border in the text modes. */
const FH_GRAPHIC = 288;
const FH_TEXT = 316;

/** The least time each command takes, in VDP clocks per byte or dot (indexed by
 *  the code in R46's high nibble) … SRCH has not been measured; it is charged
 *  LINE's read. The transfers to and from the CPU go at the CPU's pace. */
const UNIT_CYCLES: readonly number[] = [
  0, 0, 0, 0, 0, 0, /* SRCH */ 88, /* LINE */ 112, /* LMMV */ 96, /* LMMM */ 120, 0, 0,
  /* HMMV */ 48, /* HMMM */ 88, /* YMMM */ 64, 0,
];
/** … and in addition at the end of each row, or for LINE each minor step. */
const ROW_CYCLES: readonly number[] = [
  0, 0, 0, 0, 0, 0, 0, /* LINE */ 32, /* LMMV */ 64, /* LMMM */ 64, 0, 0,
  /* HMMV */ 56, /* HMMM */ 64, /* YMMM */ 0, 0,
];

/** Marks a saved state that carries the command engine's progress. */
const STATE_HAS_COMMAND_TIME = 0x80;

type CommandMode = 0 | 1 | 2 | 3;

interface V9938Command {
  code: number;
  op: number;
  mode: CommandMode;
  sx: number;
  sy: number;
  dx: number;
  dy: number;
  nx: number;
  ny: number;
  tx: number;
  ty: number;
  srcExpansion: boolean;
  dstExpansion: boolean;
  x: number;
  y: number;
  lineError: number;
  lineCount: number;
  cpuWaiting: boolean;
}

export type V9938Mode =
  | 'text1' | 'text2' | 'multicolor'
  | 'graphic1' | 'graphic2' | 'graphic3'
  | 'graphic4' | 'graphic5' | 'graphic6' | 'graphic7' | 'unknown';

/** The data book's display-mode table, indexed by the five mode bits packed as
 *  M5<<4 | M4<<3 | M3<<2 | M2<<1 | M1. Every other combination is unknown. */
const MODE_BY_BITS: readonly V9938Mode[] = (() => {
  const table: V9938Mode[] = new Array(32).fill('unknown');
  const set = (m5: number, m4: number, m3: number, m2: number, m1: number, mode: V9938Mode): void => {
    table[(m5 << 4) | (m4 << 3) | (m3 << 2) | (m2 << 1) | m1] = mode;
  };
  set(0, 0, 0, 0, 0, 'graphic1');
  set(0, 0, 0, 0, 1, 'text1');
  set(0, 0, 0, 1, 0, 'multicolor');
  set(0, 0, 1, 0, 0, 'graphic2');
  set(0, 1, 0, 0, 0, 'graphic3');
  set(0, 1, 0, 0, 1, 'text2');
  set(0, 1, 1, 0, 0, 'graphic4');
  set(1, 0, 0, 0, 0, 'graphic5');
  set(1, 0, 1, 0, 0, 'graphic6');
  set(1, 1, 1, 0, 0, 'graphic7');
  return table;
})();

export class V9938 {
  /** Private video RAM: 128KB, then the 64KB expansion bank if there is one. */
  readonly vram: Uint8Array;

  /** Where the CPU is in the current scanline, in VDP clocks from its start (0
   *  to 1367). The machine supplies it. */
  linePosition: () => number = () => 0;

  /** The 48 control registers (write-only on real hardware; kept readable
   *  here for debug/OCR). */
  readonly regs = new Uint8Array(48);

  /** Raw palette register pairs (GRB format) + the resolved ABGR pens. */
  private readonly palRegs = new Uint8Array(32);
  readonly pens = new Uint32Array(16);

  /** 14-bit address latch; combined with R14 for the full 17-bit address. */
  private addressLatch = 0;
  /** Read-ahead buffer for data-port reads. */
  private readAhead = 0;
  /** Control-port write latch state. */
  private controlFirst = 0;
  private controlSecond = false;
  /** Palette-port write latch state. */
  private paletteFirst = 0;
  private paletteSecond = false;

  /** Status registers S0–S9 (S3–S9 stay 0 until the command engine lands). */
  private readonly status = new Uint8Array(10);
  /** Blink state machine for the Text 2 blink colour table. */
  private blinkOn = false;
  private blinkCount = 0;

  /** Active command-processor operation, if any. */
  private command: V9938Command | null = null;
  /** How far the command engine has got, in clocks from the start of the
   *  current scanline. */
  private commandTime = 0;

  /** Reused scanline workspaces; rendering remains allocation-free. */
  private readonly lineBuffer = new Uint32Array(V9938_WIDTH);
  private readonly spriteLine = new Uint8Array(256);

  /** @param expansion whether the board has the 64KB expansion bank */
  constructor(private readonly expansion = true) {
    this.vram = new Uint8Array(expansion ? VRAM_SIZE : MAIN_SIZE);
  }

  // ── CPU interface ─────────────────────────────────────────────────────

  /** The full 17-bit CPU-port VRAM address. */
  private address(): number {
    return (this.regs[14] << 14) | this.addressLatch;
  }

  /** VRAM access honouring the expansion-memory select (R45 MXM). The
   *  expansion bank is only 64KB: with MXM set, accesses whose address has
   *  bit 16 set float (read 0xFF, write ignored), and so does all of it on a
   *  board without the bank. */
  private vramRead(): number {
    this.catchUp();
    let addr = this.address();
    if (this.regs[45] & R45_MXM) {
      if (this.mode() === 'graphic6' || this.mode() === 'graphic7') addr >>= 1;
      return (addr & 0x10000) || !this.expansion ? 0xFF : this.vram[EXPANSION_BASE + addr];
    }
    return this.vram[this.mapCpuAddress(addr)];
  }

  private vramWrite(val: number): void {
    this.catchUp();
    let addr = this.address();
    if (this.regs[45] & R45_MXM) {
      if (this.mode() === 'graphic6' || this.mode() === 'graphic7') addr >>= 1;
      if (!(addr & 0x10000) && this.expansion) this.vram[EXPANSION_BASE + addr] = val;
    } else {
      this.vram[this.mapCpuAddress(addr)] = val;
    }
  }

  /** G6/G7 interleave even and odd logical bytes across the two 64KB banks. */
  private mapCpuAddress(addr: number): number {
    const mode = this.mode();
    if (mode === 'graphic6' || mode === 'graphic7') {
      return ((addr & 1) << 16) | (addr >> 1);
    }
    return addr;
  }

  /** Auto-increment the 14-bit latch; on wrap R14 increments in the G4+
   *  modes (R0 M4/M5 set) — the documented V9938 quirk. */
  private incrementAddress(): void {
    this.addressLatch = (this.addressLatch + 1) & ADDR_LATCH_MASK;
    if (this.addressLatch === 0 && (this.regs[0] & 0x0C)) {
      this.regs[14] = (this.regs[14] + 1) & 7;
    }
  }

  /** Port 0 read: returns the read-ahead byte and prefetches the next. */
  readData(): number {
    const val = this.readAhead;
    this.readAhead = this.vramRead();
    this.incrementAddress();
    this.controlSecond = false;
    return val;
  }

  /** Port 0 write. */
  writeData(val: number): void {
    val &= 0xFF;
    this.vramWrite(val);
    this.readAhead = val;
    this.incrementAddress();
    this.controlSecond = false;
  }

  /**
   * Port 1 write. Two bytes: the first is latched; the second selects:
   *   10rrrrrr → write the first byte to register rrrrrr
   *   01aaaaaa → set address (write intent)
   *   00aaaaaa → set address (read intent) + prefetch
   *   11xxxxxx → ignored
   */
  writeControl(val: number): void {
    val &= 0xFF;
    if (!this.controlSecond) {
      // Unlike the TMS9918A, the first byte goes no further than its latch.
      // Games write registers from their interrupt handlers while an upload is
      // running, and carry on uploading at the address they had set.
      this.controlFirst = val;
      this.controlSecond = true;
      return;
    }
    this.controlSecond = false;
    if (val & 0x80) {
      if (!(val & 0x40)) this.registerWrite(val & 0x3F, this.controlFirst);
    } else {
      this.addressLatch = (((val & 0x3F) << 8) | this.controlFirst) & ADDR_LATCH_MASK;
      if (!(val & 0x40)) {
        this.readAhead = this.vramRead();
        this.incrementAddress();
      }
    }
  }

  /** Port 1 read: the status register selected by R15. Reading S0 clears
   *  its upper bits (F/5S/C); reading S1 clears FH. */
  readStatus(): number {
    this.controlSecond = false;
    const reg = this.regs[15] & 0x0F;
    if (reg > 9) return 0xFF;
    this.catchUp();
    if (reg === 1) this.expireLineFlag();
    else if (reg === 2) {
      const length = this.isTextMode() ? HR_TEXT : HR_GRAPHIC;
      if (this.linePosition() < length) this.status[2] |= S2_HR;
      else this.status[2] &= ~S2_HR & 0xFF;
    }
    const ret = this.status[reg];
    if (reg === 0) this.status[0] &= 0x1F;
    else if (reg === 1) this.status[1] &= ~S1_FH & 0xFF;
    else if (reg === 7) this.consumeCpuRead();
    return ret;
  }

  private isTextMode(): boolean {
    const mode = this.mode();
    return mode === 'text1' || mode === 'text2';
  }

  /** With line interrupts off nothing latches FH: it only follows the matched
   *  line, and is down again by the time the next line's left border starts. */
  private expireLineFlag(): void {
    if (this.regs[0] & R0_IE0) return;
    if (this.linePosition() >= (this.isTextMode() ? FH_TEXT : FH_GRAPHIC)) {
      this.status[1] &= ~S1_FH & 0xFF;
    }
  }

  /** Port 2 write: palette entry. Two bytes per entry (0RRR0BBB, 00000GGG);
   *  the R16 index auto-increments. */
  writePalette(val: number): void {
    val &= 0xFF;
    if (!this.paletteSecond) {
      this.paletteFirst = val;
      this.paletteSecond = true;
      return;
    }
    this.paletteSecond = false;
    const index = this.regs[16] & 0x0F;
    this.palRegs[index * 2] = this.paletteFirst & 0x77;
    this.palRegs[index * 2 + 1] = val & 0x07;
    this.pens[index] = penFromRgb((this.paletteFirst >> 4) & 7, val & 7, this.paletteFirst & 7);
    this.regs[16] = (index + 1) & 0x0F;
  }

  /** Port 3 write: indirect register write through R17 (auto-increments
   *  unless R17 bit7 is set; never writes R17 itself). */
  writeRegister(val: number): void {
    const reg = this.regs[17] & 0x3F;
    if (reg !== 17) this.registerWrite(reg, val & 0xFF);
    if (!(this.regs[17] & 0x80)) this.regs[17] = (reg + 1) & 0x3F;
  }

  /** A register write from any port path, with data-book masking. */
  private registerWrite(reg: number, val: number): void {
    if (reg > 46) return;
    this.catchUp();
    if (reg <= 27) val &= REG_MASK[reg];
    // R25-R27 are V9958-only. A V9938 reads them internally as zero.
    if (reg >= 25 && reg <= 27) val = 0;
    // R16 is the palette index pointer, not R15 (status register select) —
    // writing it resets the two-byte palette write latch so a subsequent
    // writePalette() sequence always starts clean on its first byte.
    if (reg === 16) this.paletteSecond = false;
    // Turning line interrupts on must not latch a match that has gone by.
    if (reg === 0) this.expireLineFlag();
    this.regs[reg] = val;
    // A command carries on from one bitmap mode to another, laying its dots out
    // for the new one. The other modes have no commands, so it stops there.
    if (reg <= 1 && this.command !== null) {
      const mode = this.commandMode();
      if (mode === null) this.abortCommand();
      else this.command.mode = mode;
    }
    if (reg === 13) this.startBlink();
    if (reg === 44) {
      this.status[7] = val;
      this.consumeCpuWrite(val);
    } else if (reg === 46) {
      this.startCommand(val);
    }
  }

  // ── Interrupt / frame timing ──────────────────────────────────────────

  /** Start of a frame: leaves the vertical-retrace period. */
  beginFrame(): void {
    this.status[2] &= ~S2_VR & 0xFF;
  }

  /**
   * Advance line-sensitive VDP state at the beginning of a physical line.
   *
   * The line (FH) interrupt fires at the right border of the matched line —
   * i.e. once that line has finished — not at its start. Since this is
   * called once per line before that line's own cycles run, the line that
   * "just finished" is `line - 1`: comparing against it here (rather than
   * `line` itself) delays the FH assert by one scanline call to land at the
   * right border instead of firing a full line early.
   *
   * With R18 moving the picture up, its first lines come before line 0, at the
   * end of the frame before. `linesPerFrame` is what places them there.
   */
  advanceScanline(line: number, linesPerFrame: number): void {
    let adjusted = (line - 1) - this.positionOffset(this.regs[18] >> 4);
    if (adjusted >= linesPerFrame) adjusted -= linesPerFrame;
    if (adjusted >= 0 && adjusted <= 255
      && (((adjusted + this.regs[23]) & 0xFF) === this.regs[19])) {
      this.status[1] |= S1_FH;
    } else if (!(this.regs[0] & R0_IE0)) {
      this.status[1] &= ~S1_FH & 0xFF;
    }
    this.runCommand(V9938_CYCLES_PER_LINE);
    this.commandTime = this.command === null ? 0 : this.commandTime - V9938_CYCLES_PER_LINE;
  }

  /** End of the last active line (191, or 211 with R9 LN set): raise the frame
   *  flag, enter the retrace period, flip the field flag, and advance the blink
   *  state. */
  endActiveDisplay(): void {
    this.status[0] |= S0_F;
    this.status[2] |= S2_VR;
    this.status[2] = (this.status[2] & ~S2_EO & 0xFF) | (~this.status[2] & S2_EO);
    this.advanceBlink();
  }

  /** Blink: R13 high nibble = ON period, low nibble = OFF period (in ~10
   *  frame units). Either nibble 0 pins the state, per the data book. While it
   *  is on, 80-column text shows its marked cells in the R12 colours, and a
   *  bitmap mode with an odd page selected shows the even page below it. */
  private advanceBlink(): void {
    const r13 = this.regs[13];
    const on = r13 >> 4, off = r13 & 0x0F;
    if (on === 0) { this.blinkOn = false; this.blinkCount = 0; return; }
    if (off === 0) { this.blinkOn = true; this.blinkCount = 0; return; }
    if (++this.blinkCount >= (this.blinkOn ? on : off) * 10) {
      this.blinkCount = 0;
      this.blinkOn = !this.blinkOn;
    }
  }

  /** Writing R13 starts its cycle afresh, with the ON period. */
  private startBlink(): void {
    this.blinkOn = (this.regs[13] >> 4) !== 0;
    this.blinkCount = 0;
  }

  /** Whether the INT output line is asserted. */
  interruptPending(): boolean {
    return ((this.regs[1] & R1_IE1) !== 0 && (this.status[0] & S0_F) !== 0)
      || ((this.regs[0] & R0_IE0) !== 0 && (this.status[1] & S1_FH) !== 0);
  }

  // ── Mode / geometry helpers ───────────────────────────────────────────

  /**
   * Screen mode from the five mode bits: M1 and M2 in R1 (bits 4 and 3), M3,
   * M4 and M5 in R0 (bits 1, 2 and 3).
   *
   * This is called for every rendered scanline (and by the VRAM address mapper
   * on each port transfer), so it packs the bits into an index and looks them
   * up in a 32-entry table rather than assembling a string each time.
   */
  mode(): V9938Mode {
    // The table is keyed M5<<4 | M4<<3 | M3<<2 | M2<<1 | M1, and the bits live
    // in the registers as R0 bit 3 = M5, bit 2 = M4, bit 1 = M3, R1 bit 4 =
    // M1 and R1 bit 3 = M2. Shifting each into its place:
    //   R0 bits 3..1 (M5,M4,M3) -> index bits 4..2  = (R0 & 0x0E) << 1
    //   R1 bit 3     (M2)       -> index bit 1       = (R1 & 0x08) >> 2
    //   R1 bit 4     (M1)       -> index bit 0       = (R1 & 0x10) >> 4
    const index = ((this.regs[0] & 0x0E) << 1)
      | ((this.regs[1] & 0x08) >> 2)
      | ((this.regs[1] & 0x10) >> 4);
    return MODE_BY_BITS[index];
  }

  /** True while the display is enabled (R1 BL set). */
  get displayEnabled(): boolean { return (this.regs[1] & R1_BL) !== 0; }

  /** Active display height: 192 or 212 lines (R9 LN). */
  get visibleHeight(): number { return (this.regs[9] & R9_LN) ? 212 : 192; }

  /** Backdrop colour word (R7 low nibble through the palette). */
  backdrop(): number {
    if (this.mode() === 'graphic7') return pen256(this.regs[7]);
    return this.pens[this.regs[7] & 0x0F];
  }

  // ── Rendering ─────────────────────────────────────────────────────────

  /**
   * Render one scanline as ABGR pixels starting at `rowStart` in `px`: the
   * V9938_WIDTH pixels of the picture with `border` more on each side. The span
   * is filled with the backdrop first, then the mode's pattern data is drawn.
   * Text modes centre their 480-px content with 16-px margins; the 256-class
   * graphic modes double each pixel across the full width.
   *
   * `y` counts from where the picture starts without R18's display adjust, which
   * moves the picture over the border: a line above or below the picture shows
   * the backdrop only.
   */
  renderScanline(px: Uint32Array, rowStart: number, y: number, border = 0): void {
    const backdrop = this.backdrop();
    const mode = this.mode();
    const width = V9938_WIDTH + border * 2;
    this.fillBackdrop(px, rowStart, width, mode, backdrop);
    const sourceY = y - this.positionOffset(this.regs[18] >> 4);
    if (!this.displayEnabled || sourceY < 0 || sourceY >= this.visibleHeight) return;

    const line = this.lineBuffer;
    this.fillBackdrop(line, 0, V9938_WIDTH, mode, backdrop);
    switch (mode) {
      case 'text1': this.renderText(line, 0, sourceY, 40); break;
      case 'text2': this.renderText(line, 0, sourceY, 80); break;
      case 'graphic1': this.renderGraphic1(line, 0, sourceY); break;
      case 'graphic2':
      case 'graphic3': this.renderGraphic23(line, 0, sourceY); break;
      case 'multicolor': this.renderMulticolor(line, 0, sourceY); break;
      case 'graphic4': this.renderBitmap(line, sourceY, 0); break;
      case 'graphic5': this.renderBitmap(line, sourceY, 1); break;
      case 'graphic6': this.renderBitmap(line, sourceY, 2); break;
      case 'graphic7': this.renderBitmap(line, sourceY, 3); break;
    }

    if (mode === 'graphic1' || mode === 'graphic2' || mode === 'multicolor') {
      this.renderSprites(line, sourceY, false, mode);
    } else if (mode === 'graphic3' || mode === 'graphic4' || mode === 'graphic5'
      || mode === 'graphic6' || mode === 'graphic7') {
      this.renderSprites(line, sourceY, true, mode);
    }

    const left = border + this.positionOffset(this.regs[18] & 0x0F) * 2;
    const from = Math.max(0, -left);
    const to = Math.min(V9938_WIDTH, width - left);
    px.set(from === 0 && to === V9938_WIDTH ? line : line.subarray(from, to), rowStart + left + from);
  }

  private fillBackdrop(
    px: Uint32Array,
    start: number,
    width: number,
    mode: V9938Mode,
    backdrop: number,
  ): void {
    if (mode !== 'graphic5') {
      px.fill(backdrop, start, start + width);
      return;
    }
    const even = this.pens[(this.regs[7] >> 2) & 3];
    const odd = this.pens[this.regs[7] & 3];
    for (let x = 0; x < width; x += 2) {
      px[start + x] = even;
      px[start + x + 1] = odd;
    }
  }

  /** Horizontal display adjust (R18 low nibble) in output pixels: the whole
   *  picture is shifted right by this much, so anything positioned against the
   *  framebuffer — a text overlay, cell blanking — has to shift with it. */
  get displayShiftX(): number { return this.positionOffset(this.regs[18] & 0x0F) * 2; }

  /** Vertical display adjust (R18 high nibble), in scanlines down. */
  get displayShiftY(): number { return this.positionOffset(this.regs[18] >> 4); }

  private positionOffset(value: number): number {
    value &= 0x0F;
    return value < 8 ? -value : 16 - value;
  }

  private palettePen(index: number): number {
    if (index === 0 && !(this.regs[8] & 0x20)) return this.backdrop();
    return this.pens[index & 0x0F];
  }

  /** GRAPHIC 5 (SCREEN6) colour index → pen. Each R7 byte packs two 2-bit
   *  backdrop colours (even/odd X — see fillBackdrop), so a transparent
   *  colour-0 pixel (TP clear) must pick the even or odd half depending on
   *  its own X position, unlike palettePen()'s single 4-bit backdrop. */
  private graphic5Pen(index: number, x: number): number {
    if (index === 0 && !(this.regs[8] & 0x20)) {
      return this.pens[(x & 1) ? (this.regs[7] & 3) : ((this.regs[7] >> 2) & 3)];
    }
    return this.pens[index & 3];
  }

  /** GRAPHIC 4–7 (MSX SCREEN 5–8) bitmap scanline. */
  private renderBitmap(px: Uint32Array, y: number, mode: CommandMode): void {
    const lineMask = ((this.regs[2] & 0x1F) << 3) | 7;
    const scrolled = ((y + this.regs[23]) & lineMask) & 0xFF;
    const second = this.secondField();
    if (mode === 0 || mode === 1) {
      let addr = ((this.regs[2] & 0x40) << 10) + scrolled * 128;
      if ((this.regs[2] & 0x20) && second) addr += 0x8000;
      let x = 0;
      for (let i = 0; i < 128; i++) {
        const value = this.vram[addr + i];
        if (mode === 0) {
          const a = this.palettePen(value >> 4);
          const b = this.palettePen(value & 15);
          px[x++] = a; px[x++] = a;
          px[x++] = b; px[x++] = b;
        } else {
          for (let shift = 6; shift >= 0; shift -= 2) {
            px[x] = this.graphic5Pen((value >> shift) & 3, x);
            x++;
          }
        }
      }
      return;
    }

    let logical = scrolled << 8;
    if ((this.regs[2] & 0x20) && second) logical += 0x10000;
    let x = 0;
    for (let i = 0; i < 256; i++) {
      const value = this.vram[((logical & 1) << 16) | (logical >> 1)];
      logical++;
      if (mode === 2) {
        px[x++] = this.palettePen(value >> 4);
        px[x++] = this.palettePen(value & 15);
      } else {
        const pen = value === 0 && !(this.regs[8] & 0x20) ? this.backdrop() : pen256(value);
        px[x++] = pen; px[x++] = pen;
      }
    }
  }

  /** Whether an odd page selected in R2 is the one showing: the page below it
   *  replaces it on even fields with R9's EO set, and in R13's ON period. */
  private secondField(): boolean {
    return !this.blinkOn && !((this.regs[9] & 0x04) && !(this.status[2] & S2_EO));
  }

  /**
   * Text 1 (40×24) and Text 2 (80×24): 6-px-wide glyphs, global colours
   * from R7. Text 2 adds the blink colour table (R3/R10 base, R12 colours)
   * and the 17-bit name-table masks. Pattern row = (y + R23) & 7.
   */
  private renderText(px: Uint32Array, rowStart: number, y: number, cols: number): void {
    const t2 = cols === 80;
    const row = y >> 3;
    const line = (y + this.regs[23]) & 7;
    const vram = this.vram;

    const patBase = this.regs[4] << 11;
    // R7/R12 nibbles are colour-table indices like any other: index 0 shows
    // the R7 backdrop, not palette entry 0, while TP (R8 bit 5) is clear —
    // see palettePen().
    const fg = this.palettePen(this.regs[7] >> 4);
    const bg = this.palettePen(this.regs[7] & 0x0F);
    const fgBlink = this.palettePen(this.regs[12] >> 4);
    const bgBlink = this.palettePen(this.regs[12] & 0x0F);

    let nameBase: number, nameMask: number, colourBase = 0, colourMask = 0;
    if (t2) {
      nameBase = (this.regs[2] & 0xFC) << 10;
      nameMask = ((this.regs[2] & 3) << 10) | 0x3FF;
      colourBase = ((this.regs[3] & 0xF8) << 6) + (this.regs[10] << 14);
      colourMask = ((this.regs[3] & 7) << 6) | 0x3F;
    } else {
      nameBase = this.regs[2] << 10;
      nameMask = 0xFFFF;
    }

    const margin = (V9938_WIDTH - cols * 6 * (t2 ? 1 : 2)) >> 1; // 16 px
    let x = rowStart + margin;
    let name = row * cols;
    for (let col = 0; col < cols; col++) {
      const code = vram[(nameBase + (t2 ? (name & nameMask) : name)) & MAIN_MASK];
      const bits = vram[(patBase + code * 8 + line) & MAIN_MASK];

      // Blink: a set bit in the colour table swaps R7 for R12 while the
      // blink phase is on (Text 2 only).
      let f = fg, b = bg;
      if (t2 && this.blinkOn) {
        const blinkByte = vram[(colourBase + ((name >> 3) & colourMask)) & MAIN_MASK];
        if (blinkByte & (0x80 >> (name & 7))) { f = fgBlink; b = bgBlink; }
      }
      name = t2 ? name + 1 : (name + 1) & 0x3FF;

      for (let bit = 0; bit < 6; bit++) {
        const pen = (bits & (0x80 >> bit)) ? f : b;
        if (t2) {
          px[x++] = pen;
        } else {
          px[x++] = pen;
          px[x++] = pen;
        }
      }
    }
  }

  /** Graphics 1: 32×24 cells; colours from the colour table (R3/R10 base),
   *  8-pattern groups. Doubled to 512 px. */
  private renderGraphic1(px: Uint32Array, rowStart: number, y: number): void {
    const line2 = (y + this.regs[23]) & 0xFF;
    const row = line2 >> 3;
    const vram = this.vram;
    const nameBase = (this.regs[2] << 10) + row * 32;
    const colBase = (this.regs[3] << 6) + (this.regs[10] << 14);
    const patBase = this.regs[4] << 11;
    let x = rowStart;
    for (let col = 0; col < 32; col++) {
      const code = vram[(nameBase + col) & MAIN_MASK];
      const bits = vram[(patBase + code * 8 + (line2 & 7)) & MAIN_MASK];
      const colByte = vram[(colBase + (code >> 3)) & MAIN_MASK];
      // Colour index 0 shows the R7 backdrop, not palette entry 0, while TP
      // (R8 bit 5) is clear — see palettePen().
      const fg = this.palettePen(colByte >> 4);
      const bg = this.palettePen(colByte & 0x0F);
      for (let b = 0; b < 8; b++) {
        const pen = (bits & (0x80 >> b)) ? fg : bg;
        px[x++] = pen;
        px[x++] = pen;
      }
    }
  }

  /** Graphics 2/3: per-cell patterns/colours across three vertical thirds.
   *  Doubled to 512 px. */
  private renderGraphic23(px: Uint32Array, rowStart: number, y: number): void {
    const scrolled = (y + this.regs[23]) & 0xFF;
    const vram = this.vram;
    const colMask = ((this.regs[3] & 0x7F) << 3) | 7;
    const patMask = ((this.regs[4] & 0x03) << 8) | 0xFF;
    const colBase = ((this.regs[3] & 0x80) << 6) + (this.regs[10] << 14);
    const patBase = (this.regs[4] & 0x3C) << 11;
    const nameBase = (this.regs[2] << 10) + ((scrolled >> 3) * 32);
    const third = (scrolled & 0xC0) << 2;
    const line = scrolled & 7;
    let x = rowStart;
    for (let col = 0; col < 32; col++) {
      const code = vram[(nameBase + col) & MAIN_MASK] + third;
      const bits = vram[(patBase + ((code & patMask) << 3) + line) & MAIN_MASK];
      const colByte = vram[(colBase + ((code & colMask) << 3) + line) & MAIN_MASK];
      // Colour index 0 shows the R7 backdrop, not palette entry 0, while TP
      // (R8 bit 5) is clear — see palettePen().
      const fg = this.palettePen(colByte >> 4);
      const bg = this.palettePen(colByte & 0x0F);
      for (let b = 0; b < 8; b++) {
        const pen = (bits & (0x80 >> b)) ? fg : bg;
        px[x++] = pen;
        px[x++] = pen;
      }
    }
  }

  /** Multicolor: 64×48 grid of 4×4 colour blocks, doubled to 512 px. */
  private renderMulticolor(px: Uint32Array, rowStart: number, y: number): void {
    const line2 = (y + this.regs[23]) & 0xFF;
    const row = line2 >> 3;
    const vram = this.vram;
    const nameBase = (this.regs[2] << 10) + row * 32;
    const patBase = this.regs[4] << 11;
    const seg = (line2 >> 2) & 7;
    let x = rowStart;
    for (let col = 0; col < 32; col++) {
      const code = vram[(nameBase + col) & MAIN_MASK];
      const colByte = vram[(patBase + code * 8 + seg) & MAIN_MASK];
      // Colour 0 is transparent (shows the backdrop) unless R8 TP is set.
      const left = this.palettePen(colByte >> 4);
      const right = this.palettePen(colByte & 0x0F);
      for (let b = 0; b < 8; b++) px[x++] = left;
      for (let b = 0; b < 8; b++) px[x++] = right;
    }
  }

  /** Render and evaluate one sprite scanline, including overflow/collision.
   *  Adapted from MAME's v9938.cpp (BSD-3-Clause; see THIRD_PARTY.md). */
  private renderSprites(
    px: Uint32Array,
    y: number,
    mode2: boolean,
    screenMode: V9938Mode,
  ): void {
    const col = this.spriteLine;
    col.fill(0);
    if (this.regs[8] & 0x02) return;

    let attr = mode2
      ? ((this.regs[5] & 0xFC) << 7) + (this.regs[11] << 15)
      : (this.regs[5] << 7) + (this.regs[11] << 15);
    const colourBase = ((this.regs[5] & 0xF8) << 7) + (this.regs[11] << 15);
    const colourMask = ((this.regs[5] & 3) << 3) | 7;
    const patternBase = this.regs[6] << 11;
    const size = (this.regs[1] & 2) ? 16 : 8;
    const magnified = (this.regs[1] & 1) !== 0;
    const height = size * (magnified ? 2 : 1);
    const limit = mode2 ? 8 : 4;
    const terminator = mode2 ? 216 : 208;
    let visible = 0;
    let lastSprite = 31;
    let baseSeen = false;

    for (let sprite = 0; sprite < 32; sprite++, attr += 4) {
      let sy = this.displayVramRead(attr);
      if (sy === terminator) { lastSprite = sprite; break; }
      sy = (sy - this.regs[23]) & 0xFF;
      sy = sy > terminator ? -((~sy) & 0xFF) : sy + 1;
      if (y < sy || y >= sy + height) continue;

      if (visible === limit) {
        if (!(this.status[0] & 0xC0)) {
          this.status[0] = (this.status[0] & 0xA0) | 0x40 | sprite;
        }
        break;
      }
      visible++;

      let line = y - sy;
      if (magnified) line >>= 1;
      let colour = mode2
        ? this.displayVramRead(colourBase + ((sprite & colourMask) * 16) + line)
        : this.displayVramRead(attr + 3);
      const cc = mode2 && (colour & 0x40) !== 0;
      const collisionEnabled = !mode2 || (colour & 0x60) === 0;
      if (!cc) baseSeen = true;
      if (cc && !baseSeen) continue;

      let sx = this.displayVramRead(attr + 1);
      if (colour & 0x80) sx -= 32;
      let pattern = this.displayVramRead(attr + 2);
      if (size === 16) pattern &= 0xFC;
      const patternAddr = patternBase + pattern * 8 + line;
      let bits = this.displayVramRead(patternAddr) << 8;
      if (size === 16) bits |= this.displayVramRead(patternAddr + 16);
      const count = size;
      colour &= 0x0F;

      for (let bit = 0; bit < count; bit++) {
        const solid = (bits & (0x8000 >> bit)) !== 0;
        const repeat = magnified ? 2 : 1;
        for (let zoom = 0; zoom < repeat; zoom++) {
          const x = sx + bit * repeat + zoom;
          if (x < 0 || x >= 256 || !solid) continue;

          if (collisionEnabled && (colour & 0x0F) !== 0 && (col[x] & 0x40)) {
            this.setSpriteCollision(x, y);
          }
          if (collisionEnabled && (colour & 0x0F) !== 0) col[x] |= 0x40;

          if (colour !== 0 || (this.regs[8] & 0x20)) {
            if (cc && (col[x] & 0x80)) {
              col[x] = (col[x] & 0xF0) | ((col[x] | colour) & 0x0F);
            } else if (!(col[x] & 0x80)) {
              col[x] |= 0x80 | colour;
            }
          }
        }
      }
    }

    if (!(this.status[0] & 0x40)) {
      this.status[0] = (this.status[0] & 0xA0) | (lastSprite & 0x1F);
    }

    for (let x = 0; x < 256; x++) {
      if (!(col[x] & 0x80)) continue;
      const colour = col[x] & 0x0F;
      const dst = x * 2;
      if (screenMode === 'graphic5') {
        px[dst] = this.pens[(colour >> 2) & 3];
        px[dst + 1] = this.pens[colour & 3];
      } else if (screenMode === 'graphic7') {
        const [r, g, b] = GRAPHIC7_SPRITE_RGB[colour];
        px[dst] = px[dst + 1] = penFromRgb(r, g, b);
      } else {
        px[dst] = px[dst + 1] = this.pens[colour];
      }
    }
  }

  private displayVramRead(addr: number): number {
    const mode = this.mode();
    if (mode === 'graphic6' || mode === 'graphic7') {
      return this.vram[((addr & 1) << 16) | ((addr >> 1) & 0xFFFF)];
    }
    return this.vram[addr & MAIN_MASK];
  }

  private setSpriteCollision(x: number, y: number): void {
    if (this.status[0] & 0x20) return;
    this.status[0] |= 0x20;
    // The V9938 reports collision coordinates in its internal timing space:
    // active-display X/Y are biased by 12 and 8 respectively.
    x += 12;
    y += 8;
    this.status[3] = x & 0xFF;
    this.status[4] = 0xFE | ((x >> 8) & 1);
    this.status[5] = y & 0xFF;
    this.status[6] = 0xFC | ((this.status[2] & S2_EO) ? 2 : 0) | ((y >> 8) & 1);
  }

  // ── Command processor ───────────────────────────────────────────────

  private commandMode(): CommandMode | null {
    switch (this.mode()) {
      case 'graphic4': return 0;
      case 'graphic5': return 1;
      case 'graphic6': return 2;
      case 'graphic7': return 3;
      default: return null;
    }
  }

  private startCommand(value: number): void {
    const code = value >> 4;
    if (code === 0) { this.abortCommand(); return; }
    if (code < 4) return;
    const mode = this.commandMode();
    if (mode === null) return;

    const sx = (this.regs[32] | (this.regs[33] << 8)) & 0x1FF;
    const sy = (this.regs[34] | (this.regs[35] << 8)) & 0x3FF;
    const dx = (this.regs[36] | (this.regs[37] << 8)) & 0x1FF;
    const dy = (this.regs[38] | (this.regs[39] << 8)) & 0x3FF;
    const ppb = [2, 4, 2, 1][mode];
    const highSpeed = code >= 0x0C;
    let nx = (this.regs[40] | (this.regs[41] << 8)) & 0x3FF;
    let ny = (this.regs[42] | (this.regs[43] << 8)) & 0x3FF;
    if (code !== 7) {
      if (nx === 0) nx = 1024;
      if (ny === 0) ny = 1024;
    }
    // A byte command drops the odd dots; with none left it does the whole width.
    if (highSpeed) nx = Math.floor(nx / ppb) || 1024;

    // POINT and PSET are immediate and do not assert CE.
    if (code === 4) {
      const colour = this.point(mode, (this.regs[45] & 0x10) !== 0, sx, sy);
      this.regs[44] = this.status[7] = colour;
      this.status[2] &= ~(S2_CE | S2_TR) & 0xFF;
      return;
    }
    if (code === 5) {
      this.pset(mode, (this.regs[45] & 0x20) !== 0, dx, dy, this.regs[44], value & 0x0F);
      this.status[2] &= ~(S2_CE | S2_TR) & 0xFF;
      return;
    }

    if (code === 0x0E) {
      const width = [256, 512, 512, 256][mode];
      nx = (this.regs[45] & 0x04)
        ? Math.floor(dx / ppb) + 1
        : Math.ceil((width - dx) / ppb);
    }

    this.command = {
      code,
      op: value & 0x0F,
      mode,
      sx, sy, dx, dy, nx, ny,
      tx: (this.regs[45] & 0x04) ? -(highSpeed ? ppb : 1) : (highSpeed ? ppb : 1),
      ty: (this.regs[45] & 0x08) ? -1 : 1,
      srcExpansion: (this.regs[45] & 0x10) !== 0,
      dstExpansion: (this.regs[45] & 0x20) !== 0,
      x: 0,
      y: 0,
      lineError: Math.max(0, (nx - 1) >> 1),
      lineCount: 0,
      cpuWaiting: code === 0x0A || code === 0x0B || code === 0x0F,
    };
    this.status[2] = (this.status[2] | S2_CE) & ~S2_TR;
    this.commandTime = this.linePosition();

    if (code === 0x0A) this.prepareCpuRead();
    else if (code === 0x0B || code === 0x0F) {
      // LMMC/HMMC: the value already sitting in R44 (CLR) when R46 is
      // written is the first byte transferred (MSX2 Technical Handbook;
      // same behaviour seen in openMSX's CmdEngine). The CPU then supplies bytes 2..n via R44.
      this.status[2] |= S2_TR;
      this.consumeCpuWrite(this.regs[44]);
    }
  }

  private abortCommand(): void {
    this.command = null;
    this.status[2] &= ~(S2_CE | S2_TR) & 0xFF;
  }

  private finishCommand(): void {
    const c = this.command;
    if (c === null) return;
    const finalSy = (c.sy + c.y * c.ty) & 0x3FF;
    const finalDy = (c.dy + c.y * c.ty) & 0x3FF;
    this.regs[34] = finalSy & 0xFF;
    this.regs[35] = (finalSy >> 8) & 3;
    this.regs[38] = finalDy & 0xFF;
    this.regs[39] = (finalDy >> 8) & 3;
    this.regs[42] = 0;
    this.regs[43] = 0;
    this.abortCommand();
    // The chip took the last byte of an LMMC or HMMC and is ready for another,
    // so TR stays up. Programs wait for TR before they look at CE.
    if (c.code === 0x0B || c.code === 0x0F) this.status[2] |= S2_TR;
  }

  private advanceCommandPosition(c: V9938Command): boolean {
    c.x++;
    const width = [256, 512, 512, 256][c.mode];
    const srcX = c.sx + c.x * c.tx;
    const dstX = c.dx + c.x * c.tx;
    const sourceUsed = c.code === 9 || c.code === 0x0A || c.code === 0x0D;
    const destUsed = c.code !== 0x0A;
    const inBounds = (!sourceUsed || (srcX >= 0 && srcX < width))
      && (!destUsed || (dstX >= 0 && dstX < width));
    if (c.x < c.nx && inBounds) return false;
    c.x = 0;
    c.y++;
    return c.y >= c.ny
      || ((c.sy + c.y * c.ty) < 0)
      || ((c.dy + c.y * c.ty) < 0);
  }

  private consumeCpuWrite(value: number): void {
    const c = this.command;
    // A byte with no command to take it just sits there: no longer ready.
    if (c === null) { this.status[2] &= ~S2_TR & 0xFF; return; }
    if (!(this.status[2] & S2_TR) || (c.code !== 0x0B && c.code !== 0x0F)) return;
    this.status[2] &= ~S2_TR & 0xFF;
    const x = c.dx + c.x * c.tx;
    const y = c.dy + c.y * c.ty;
    if (c.code === 0x0B) this.pset(c.mode, c.dstExpansion, x, y, value, c.op);
    else this.writeCommandByte(c.mode, c.dstExpansion, x, y, value);
    if (this.advanceCommandPosition(c)) this.finishCommand();
    else this.status[2] |= S2_TR;
  }

  private prepareCpuRead(): void {
    const c = this.command;
    if (c === null || c.code !== 0x0A) return;
    const x = c.sx + c.x * c.tx;
    const y = c.sy + c.y * c.ty;
    this.regs[44] = this.status[7] = this.point(c.mode, c.srcExpansion, x, y);
    this.status[2] |= S2_TR;
  }

  private consumeCpuRead(): void {
    const c = this.command;
    if (c === null || c.code !== 0x0A || !(this.status[2] & S2_TR)) return;
    this.status[2] &= ~S2_TR & 0xFF;
    if (this.advanceCommandPosition(c)) this.finishCommand();
    else this.prepareCpuRead();
  }

  /** Bring the command engine up to where the CPU is. */
  private catchUp(): void {
    if (this.command !== null) this.runCommand(this.linePosition());
  }

  /** Run the command until its next byte or dot would end after `until`. */
  private runCommand(until: number): void {
    const c = this.command;
    if (c === null || c.cpuWaiting) return;
    const unit = UNIT_CYCLES[c.code];
    const row = ROW_CYCLES[c.code];
    while (this.command === c && this.commandTime + unit <= until) {
      this.commandTime += unit;
      const startRow = c.y;
      const sx = c.sx + c.x * c.tx;
      const sy = c.sy + c.y * c.ty;
      const dx = c.dx + c.x * c.tx;
      const dy = c.dy + c.y * c.ty;

      switch (c.code) {
        case 6: { // SRCH
          const equal = this.point(c.mode, c.srcExpansion, sx, sy) === (this.regs[44] & [15, 3, 15, 255][c.mode]);
          if (equal !== ((this.regs[45] & 0x02) !== 0)) {
            this.status[2] |= S2_BD;
            this.status[8] = sx & 0xFF;
            this.status[9] = 0xFE | ((sx >> 8) & 1);
            this.finishCommand();
            continue;
          }
          const width = [256, 512, 512, 256][c.mode];
          if (sx + c.tx < 0 || sx + c.tx >= width) {
            this.status[2] &= ~S2_BD & 0xFF;
            this.finishCommand();
            continue;
          }
          c.x++;
          break;
        }
        case 7:
          if (this.stepLine(c)) this.commandTime += row;
          break;
        case 8: // LMMV
          this.pset(c.mode, c.dstExpansion, dx, dy, this.regs[44], c.op);
          if (this.advanceCommandPosition(c)) this.finishCommand();
          break;
        case 9: // LMMM
          this.pset(c.mode, c.dstExpansion, dx, dy,
            this.point(c.mode, c.srcExpansion, sx, sy), c.op);
          if (this.advanceCommandPosition(c)) this.finishCommand();
          break;
        case 0x0C: // HMMV
          this.writeCommandByte(c.mode, c.dstExpansion, dx, dy, this.regs[44]);
          if (this.advanceCommandPosition(c)) this.finishCommand();
          break;
        case 0x0D: // HMMM
          this.writeCommandByte(c.mode, c.dstExpansion, dx, dy,
            this.readCommandByte(c.mode, c.srcExpansion, sx, sy));
          if (this.advanceCommandPosition(c)) this.finishCommand();
          break;
        case 0x0E: // YMMM
          this.writeCommandByte(c.mode, c.dstExpansion, dx, dy,
            this.readCommandByte(c.mode, c.dstExpansion, dx, sy));
          if (this.advanceCommandPosition(c)) this.finishCommand();
          break;
        default:
          this.finishCommand();
          break;
      }
      if (c.y !== startRow) this.commandTime += row;
    }
  }

  /** Draw LINE's next dot; true if it then moved a step the short way. */
  private stepLine(c: V9938Command): boolean {
    const majorY = (this.regs[45] & 1) !== 0;
    const major = c.nx;
    const minor = c.ny;
    this.pset(c.mode, c.dstExpansion, c.dx, c.dy, this.regs[44], c.op);
    c.lineCount++;
    if (c.lineCount > major) { this.finishCommand(); return false; }
    if (majorY) c.dy += c.ty;
    else c.dx += c.tx;
    c.lineError -= minor;
    if (c.lineError < 0) {
      c.lineError += major;
      if (majorY) c.dx += c.tx;
      else c.dy += c.ty;
      return true;
    }
    return false;
  }

  // The address and pixel arithmetic in the next three is adapted from MAME's
  // v9938.cpp (BSD-3-Clause; see THIRD_PARTY.md).
  private commandAddress(mode: CommandMode, expansion: boolean, x: number, y: number): number {
    if (expansion) {
      return EXPANSION_BASE + ((y & 0x1FF) << 7)
        + ((x & [255, 511, 511, 255][mode]) >> [1, 2, 1, 0][mode]);
    }
    switch (mode) {
      case 0: return ((y & 0x3FF) << 7) + ((x & 255) >> 1);
      case 1: return ((y & 0x3FF) << 7) + ((x & 511) >> 2);
      case 2: return ((x & 2) << 15) + ((y & 0x1FF) << 7) + ((x & 511) >> 2);
      case 3: return ((x & 1) << 16) + ((y & 0x1FF) << 7) + ((x >> 1) & 127);
    }
  }

  private point(mode: CommandMode, expansion: boolean, x: number, y: number): number {
    const value = this.readCommandByte(mode, expansion, x, y);
    switch (mode) {
      case 0:
      case 2: return (value >> (((~x) & 1) << 2)) & 15;
      case 1: return (value >> (((~x) & 3) << 1)) & 3;
      case 3: return value;
    }
  }

  private pset(
    mode: CommandMode,
    expansion: boolean,
    x: number,
    y: number,
    colour: number,
    op: number,
  ): void {
    if (expansion && !this.expansion) return;
    const addr = this.commandAddress(mode, expansion, x, y);
    const shifts = [((~x) & 1) << 2, ((~x) & 3) << 1, ((~x) & 1) << 2, 0];
    const masks = [15, 3, 15, 255];
    const shift = shifts[mode];
    const pixelMask = masks[mode];
    const src = colour & pixelMask;
    if (op & 8 && src === 0) return;
    const oldByte = this.vram[addr];
    const old = (oldByte >> shift) & pixelMask;
    let result: number;
    switch (op & 7) {
      case 0: result = src; break;
      case 1: result = old & src; break;
      case 2: result = old | src; break;
      case 3: result = old ^ src; break;
      case 4: result = (~src) & pixelMask; break;
      default: return;
    }
    this.vram[addr] = (oldByte & ~(pixelMask << shift)) | (result << shift);
  }

  /** A byte for the command engine; an expansion bank that is not there reads
   *  0xFF, and ignores writes. */
  private readCommandByte(mode: CommandMode, expansion: boolean, x: number, y: number): number {
    if (expansion && !this.expansion) return 0xFF;
    return this.vram[this.commandAddress(mode, expansion, x, y)];
  }

  private writeCommandByte(
    mode: CommandMode,
    expansion: boolean,
    x: number,
    y: number,
    value: number,
  ): void {
    if (expansion && !this.expansion) return;
    this.vram[this.commandAddress(mode, expansion, x, y)] = value & 0xFF;
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────

  reset(): void {
    this.vram.fill(0);
    this.regs.fill(0);
    this.addressLatch = 0;
    this.readAhead = 0;
    this.controlFirst = 0;
    this.controlSecond = false;
    this.paletteFirst = 0;
    this.paletteSecond = false;
    this.status.fill(0);
    this.commandTime = 0;
    // Power-up state per the data book: S2 reports the retrace and border
    // flags set.
    this.status[2] = 0x0C;
    this.status[4] = 0xFE;
    this.status[6] = 0xFC;
    this.blinkOn = false;
    this.blinkCount = 0;
    this.command = null;
    for (let i = 0; i < 16; i++) {
      const g = RESET_PALETTE[i * 3], r = RESET_PALETTE[i * 3 + 1], b = RESET_PALETTE[i * 3 + 2];
      this.palRegs[i * 2] = (r << 4) | b;
      this.palRegs[i * 2 + 1] = g;
      this.pens[i] = penFromRgb(r, g, b);
    }
  }

  // ── Snapshot state ────────────────────────────────────────────────────
  /** VRAM, registers, palette, the port latches, status, blink phase and the
   *  command engine mid-operation. */
  saveState(w: StateSink): void {
    w.raw(this.vram);
    w.raw(this.regs);
    w.raw(this.palRegs);
    w.u16(this.addressLatch); w.u8(this.readAhead);
    w.u8(this.controlFirst); w.bool(this.controlSecond);
    w.u8(this.paletteFirst); w.bool(this.paletteSecond);
    w.raw(this.status);
    // This byte was once a counter below 8.
    w.u8(STATE_HAS_COMMAND_TIME); w.f64(this.commandTime);
    w.bool(this.blinkOn); w.u16(this.blinkCount);
    const c = this.command;
    w.bool(c !== null);
    if (c) {
      w.u8(c.code); w.u8(c.op); w.u8(c.mode);
      for (const v of [c.sx, c.sy, c.dx, c.dy, c.nx, c.ny, c.tx, c.ty, c.x, c.y,
        c.lineError, c.lineCount]) w.f64(v);
      w.bool(c.srcExpansion); w.bool(c.dstExpansion); w.bool(c.cpuWaiting);
    }
  }

  loadState(r: StateSource): void {
    r.rawInto(this.vram);
    r.rawInto(this.regs);
    r.rawInto(this.palRegs);
    for (let i = 0; i < 16; i++) {
      const rb = this.palRegs[i * 2];
      this.pens[i] = penFromRgb((rb >> 4) & 7, this.palRegs[i * 2 + 1] & 7, rb & 7);
    }
    this.addressLatch = r.u16() & ADDR_LATCH_MASK; this.readAhead = r.u8();
    this.controlFirst = r.u8(); this.controlSecond = r.bool();
    this.paletteFirst = r.u8(); this.paletteSecond = r.bool();
    r.rawInto(this.status);
    this.commandTime = r.u8() === STATE_HAS_COMMAND_TIME ? r.f64() : 0;
    this.blinkOn = r.bool(); this.blinkCount = r.u16();
    if (r.bool()) {
      const code = r.u8(), op = r.u8(), mode = (r.u8() & 3) as CommandMode;
      const n = (): number => r.f64();
      const sx = n(), sy = n(), dx = n(), dy = n(), nx = n(), ny = n(), tx = n(), ty = n();
      const x = n(), y = n(), lineError = n(), lineCount = n();
      this.command = {
        code, op, mode, sx, sy, dx, dy, nx, ny, tx, ty, x, y,
        lineError, lineCount,
        srcExpansion: r.bool(), dstExpansion: r.bool(), cpuWaiting: r.bool(),
      };
    } else {
      this.command = null;
    }
  }
}
