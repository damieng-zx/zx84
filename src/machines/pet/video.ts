/**
 * The PET's video: characters from the screen RAM through the character ROM,
 * white (or green) on black, timed by a chain of counters on the first boards
 * and by a 6845 on the later ones (see `constants.ts`).
 *
 * There is no colour, no bitmap and no border. A screen code's top bit shows the
 * character reversed, and one line from the VIA picks which half of the ROM the
 * other seven bits look in: capitals and graphics, or lower and upper case.
 *
 * The signal that software goes by is the retrace: high while the counters are
 * in the 200 lines of picture and low for the 60 after them, or low for as long
 * as the 6845 holds its vertical sync. The machine's 60 Hz (or 50) interrupt is
 * its falling edge.
 *
 * On the 6845 boards the start address has bits to spare, since the screen is
 * at most 1K addresses long. Address bit 12, set in every table the ROMs have,
 * reverses the whole screen when it is clear. The ROM has eight lines to a
 * character, and any further lines the 6845 is asked for are dark.
 *
 * The picture is drawn as the beam goes: up to the end of each line as it
 * passes, and up to the cycle of any write that changes what is shown.
 */

import type { Crtc6845 } from '@/cores/crtc-6845.ts';
import { R_HORIZ_DISPLAYED, R_HORIZ_TOTAL, R_MAX_RASTER, R_VERT_ADJUST, R_VERT_DISPLAYED, R_VERT_TOTAL } from '@/cores/crtc-6845.ts';
import {
  PET_FLAT_PAPER, PET_LINES, PET_VISIBLE_LINES, petScreen, petTiming, type PetPhosphor, type PetScreen,
} from './constants.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { PetMemory } from './memory.ts';
import type { PetBoard } from './models.ts';

/** The start address bit that is set for a picture the right way round. */
const MA_NORMAL = 0x1000;
/** The frames a monitor could hold, in cycles: outside them the 6845 has not
 *  been set up yet. */
const MIN_FRAME = 8_000;
const MAX_FRAME = 40_000;

export class PetVideo {
  readonly screen: PetScreen;
  readonly pixels32: Uint32Array;
  readonly pixels: Uint8Array;
  ink: number;
  paper: number;

  /** The second half of the character ROM (lower case) is chosen. */
  lowerCase = false;
  /** The screen is blanked (the PET 2001's, from the PIA). */
  blanked = false;

  /** The frame in progress, as it was when it began. */
  cyclesPerLine: number;
  lines: number;
  private set = true;
  private line = 0;
  private lineStart = 0;
  private drawn = 0;
  private top = 0;
  private shown = 0;
  private shape = -1;
  /** The retrace line, and who hears of its edges. */
  retrace = true;
  onRetrace: (level: boolean) => void = () => {};

  constructor(
    private readonly board: PetBoard, private readonly mem: PetMemory, private readonly crtc: Crtc6845 | null,
    private readonly phosphor: PetPhosphor,
  ) {
    this.screen = petScreen(board);
    this.pixels32 = new Uint32Array(this.screen.width * this.screen.height);
    this.pixels = new Uint8Array(this.pixels32.buffer);
    this.ink = phosphor.ink;
    this.paper = phosphor.paper;
    const timing = petTiming(board);
    this.cyclesPerLine = timing.cyclesPerLine;
    this.lines = timing.linesPerFrame;
    this.pixels32.fill(this.paper);
  }

  reset(): void {
    this.crtc?.reset();
    this.lowerCase = false;
    this.blanked = false;
    this.shape = -1;
    this.retrace = true;
    this.pixels32.fill(this.paper);
  }

  setFlatPanel(on: boolean): void { this.paper = on ? PET_FLAT_PAPER : this.phosphor.paper; }

  /** Work out how long the next frame is, from the 6845's registers. */
  private readGeometry(): void {
    const crtc = this.crtc;
    if (!crtc) return;
    const r = crtc.regs;
    const cycles = r[R_HORIZ_TOTAL] + 1;
    const lines = (r[R_VERT_TOTAL] + 1) * (r[R_MAX_RASTER] + 1) + r[R_VERT_ADJUST];
    this.set = cycles * lines >= MIN_FRAME && cycles * lines <= MAX_FRAME;
    const usual = petTiming(this.board);
    this.cyclesPerLine = this.set ? cycles : usual.cyclesPerLine;
    this.lines = this.set ? lines : usual.linesPerFrame;
  }

  /** Cycles in the frame that begins next. */
  nextFrameCycles(): number {
    this.readGeometry();
    return this.cyclesPerLine * this.lines;
  }

  /** Start a frame at CPU cycle `t`, of the length last answered. */
  beginFrame(t: number): void {
    this.line = 0;
    this.lineStart = t;
    this.drawn = 0;
    this.shown = 0;
    let height = PET_VISIBLE_LINES;
    let shape = 0;
    if (this.crtc) {
      const r = this.crtc.regs;
      this.crtc.beginFrame();
      height = r[R_VERT_DISPLAYED] * (r[R_MAX_RASTER] + 1);
      shape = (this.set ? 1 : 0) | (r[R_HORIZ_DISPLAYED] << 1) | (r[R_VERT_DISPLAYED] << 9) | (r[R_MAX_RASTER] << 17);
    }
    this.top = this.screen.borderTop + Math.max(0, (this.screen.activeHeight - height) >> 1);
    // A picture of another shape leaves some of the last one behind.
    if (shape !== this.shape) { this.shape = shape; this.pixels32.fill(this.paper); }
    this.setRetrace(this.crtc ? !this.crtc.vsyncActive : true);
  }

  private setRetrace(level: boolean): void {
    if (level === this.retrace) return;
    this.retrace = level;
    this.onRetrace(level);
  }

  /** Finish every line that ends by CPU cycle `t`. */
  runTo(t: number): void {
    const cpl = this.cyclesPerLine;
    while (t - this.lineStart >= cpl && this.line < this.lines) {
      this.drawUntil(cpl);
      this.lineStart += cpl;
      this.line++;
      this.drawn = 0;
      if (this.crtc) {
        if (this.showing) this.shown++;
        this.crtc.advanceLine();
        this.setRetrace(!this.crtc.vsyncActive);
      } else {
        this.setRetrace(this.line < PET_VISIBLE_LINES || this.line >= PET_LINES);
      }
    }
  }

  /** Draw the picture up to CPU cycle `t`: what is shown is about to change. */
  drawTo(t: number): void {
    this.runTo(t);
    if (this.line < this.lines) this.drawUntil(t - this.lineStart);
  }

  /** The line the beam is on carries picture. */
  private get showing(): boolean {
    return this.crtc ? this.set && this.crtc.inVerticalDisplay : this.line < PET_VISIBLE_LINES;
  }

  /** Draw the cycles of this line before `cycle` that are not drawn yet. */
  private drawUntil(cycle: number): void {
    if (cycle <= this.drawn) return;
    const from = this.drawn;
    this.drawn = cycle;
    if (!this.showing) return;
    const { screen, crtc, mem, ink, paper } = this;
    const y = this.top + (crtc ? this.shown : this.line);
    if (y >= screen.height) return;
    const wide = this.board.columns === 80;
    const width = Math.min(crtc ? crtc.regs[R_HORIZ_DISPLAYED] : 40, 40);
    const to = Math.min(cycle, width);
    const raster = crtc ? crtc.rasterAddress : this.line & 7;
    const start = crtc ? crtc.rowAddress : (this.line >> 3) * 40;
    const reversed = crtc !== null && (start & MA_NORMAL) === 0;
    const dark = this.blanked || raster > 7;
    const glyphs = (this.lowerCase ? 0x400 : 0) | (raster & 7);
    const vram = mem.screen, chargen = mem.chargen, px = this.pixels32;
    const cells = wide ? 2 : 1;
    let at = y * screen.width + screen.borderLeft + from * cells * 8;
    for (let c = from; c < to; c++) {
      const cell = ((start + c) & 0x3FF) * cells;
      for (let half = 0; half < cells; half++) {
        const code = vram[cell + half];
        let bits = 0;
        if (!dark) {
          bits = chargen[glyphs | ((code & 0x7F) << 3)];
          if (((code & 0x80) !== 0) !== reversed) bits ^= 0xFF;
        }
        for (let mask = 0x80; mask !== 0; mask >>= 1) px[at++] = (bits & mask) !== 0 ? ink : paper;
      }
    }
  }

  /** Lines of the row a character is drawn in, for the text overlay. */
  get rowLines(): number { return this.crtc ? this.crtc.regs[R_MAX_RASTER] + 1 : 8; }
  /** Rows of characters shown, 25 while a 6845 has not been set up. */
  get textRows(): number {
    const rows = this.crtc ? this.crtc.regs[R_VERT_DISPLAYED] & 0x7F : 25;
    return rows > 0 && rows <= 60 ? rows : 25;
  }
  /** The buffer line the text starts on. */
  get textTop(): number { return this.top; }
  /** The screen RAM address of the first character. */
  get textStart(): number { return this.crtc ? this.crtc.displayStart & 0x3FF : 0; }
  /** The whole screen is reversed. */
  get reversed(): boolean { return this.crtc !== null && (this.crtc.displayStart & MA_NORMAL) === 0; }
  /** The raster line the beam is on. */
  get rasterLine(): number { return this.line; }

  saveState(w: StateWriter): void {
    w.bool(this.lowerCase); w.bool(this.blanked); w.bool(this.retrace);
    this.crtc?.saveState(w);
  }

  /** The picture is drawn again from the next frame on. */
  loadState(r: StateReader): void {
    this.lowerCase = r.bool(); this.blanked = r.bool(); this.retrace = r.bool();
    this.crtc?.loadState(r);
    this.shape = -1;
  }
}
