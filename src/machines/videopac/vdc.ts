/**
 * Intel 8244 (NTSC) and 8245 (PAL): the Videopac family's picture and sound
 * chip. The sound half is in `vdc-sound.ts`.
 *
 * There is no screen memory. The chip draws, front to back:
 *
 *  - four 8 × 8 sprites (the "minor system"), sprite 0 in front;
 *  - 12 single characters and 4 rows of four (the "major system"), from 64
 *    shapes inside the chip;
 *  - a grid of 9 × 8 cells;
 *  - the background.
 *
 * The picture is drawn as the beam moves. `runTo` brings it up to a half-dot
 * with the registers as they are, and every register access calls it first, so a
 * change shows from its own half-dot on. A line with no access in it is drawn in
 * one go.
 *
 * **Objects run on their own.** A character or sprite starts on the line its Y
 * register names and carries on until its end-of-pattern signal. A character's
 * row is not counted from its start: the chip adds the line number to the
 * pointer register, so a program sets the pointer to `shape × 8 − Y ÷ 2`, and the
 * end comes when that sum reaches the last row of a shape. A row of four takes
 * its end from its fourth character. Start and end are only recognised while the
 * display is on. A program that turns it on part-way through an object's first
 * line still gets the object: Dynasty does it for five of its eight rows. One
 * that turns it off over the end keeps the object going into whatever its pointer
 * then names, which is how Backgammon shows more characters than there are
 * registers.
 *
 * Times are absolute half-dots. Behaviour is from Daniel Boris's Odyssey 2
 * Technical Specs, the G7000 service manual, and the hardware findings noted in
 * MAME's `i8244.cpp`, read as a reference.
 */

import {
  HBL_START, LAST_LINE, NTSC_FIRST_LINE, PAL_FIRST_LINE, VDC_LINES, VIDEOPAC_WIDTH, type VideopacTiming,
} from './constants.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { characterSet } from './charset.ts';
import { VdcSound } from './vdc-sound.ts';

/** Bits of the control register, $A0. */
export const CTRL_STROBE = 0x02;
export const CTRL_SOUND_IRQ = 0x04;
export const CTRL_GRID = 0x08;
export const CTRL_EXTERNAL_IRQ = 0x10;
export const CTRL_DISPLAY = 0x20;
export const CTRL_DOTS = 0x40;
export const CTRL_FILL = 0x80;

/** Bits of the status register, $A1. */
export const STAT_DISPLAY = 0x01;
/** The sound pattern has been played through. */
export const STAT_SOUND = 0x04;
export const STAT_STROBE = 0x02;
export const STAT_VBLANK = 0x08;
/** An object has touched the picture on the CX input. */
export const STAT_EXTERNAL = 0x40;
export const STAT_OVERLAP = 0x80;

/** What is on a half-dot, as the collision register numbers it. */
const M_SPRITES = 0x0F;
const M_GRID_V = 0x10;
const M_GRID_H = 0x20;
const M_GRID = M_GRID_V | M_GRID_H;
/** The chip's CX input, from another picture source. */
const M_EXTERNAL = 0x40;
const M_CHAR = 0x80;

/** The status register's display bit is high from here to the burst gate. */
const STAT_DISPLAY_FROM = 225;

/** An object with X register 0 starts five dots into the line. */
const OBJECT_X = 5;
const GRID_X = 13;
const GRID_Y = 24;
const CELL_W = 16;
const CELL_H = 24;

const SINGLES = 12;
const QUADS = 4;
const CHARACTERS = SINGLES + QUADS;
const NO_OWNER = 0xFF;

/** A second picture, laid over this one or under it dot by dot (the G7400). */
export interface SecondPicture {
  /** The last line of the two together, which may be in this chip's blanking. */
  readonly lastLine: number;
  /** Bring the second picture up to half-dot `now`. */
  runTo(now: number): void;
  /** What it puts on the CX input at half-dot `h` of the line being drawn. */
  touches(h: number): boolean;
  /** Mix it into half-dots `from` to `to` of a line that starts at `dots[at]`. */
  mix(dots: Uint8Array, at: number, from: number, to: number): void;
}

export class Vdc {
  readonly regs = new Uint8Array(0x100);
  /** The 64 shapes, 8 bytes each. */
  charset = characterSet();

  /** The board forces the luminance output on (P17 low). */
  bright = false;
  /** The 8 dim colours, then the 8 bright ones, as RGBA in memory order. Bit 0
   *  of a colour is red, bit 1 green, bit 2 blue. */
  palette: Uint32Array = new Uint32Array(16);

  readonly width = VIDEOPAC_WIDTH;
  readonly height: number;
  /** The frame being drawn, as colour numbers. */
  readonly dots: Uint8Array;
  /** The last frame finished. */
  readonly pixels: Uint8Array;
  private readonly rgba: Uint32Array;
  /** Frames finished. */
  frames = 0;

  readonly sound: VdcSound;

  /** The chip's interrupt request. */
  irq = false;
  private status = 0;
  private collided = 0;
  private latchedX = 0;
  private latchedY = 0;

  /** VBL rises: at the start of blanking, and again on a PAL board when it puts
   *  the chip in slave mode. */
  onVblRise: (slave: boolean) => void = () => {};

  /** Half-dot the frame in progress started at. */
  frameStart = 0;
  /** Half-dot of the next rise of VBL. The chip has to be run to it on time. */
  nextEvent = 0;
  /** The beam: everything before this is drawn. */
  private line = 0;
  private h = 0;

  private readonly perLine: number;
  private readonly lines: number;
  private readonly ntsc: boolean;
  private readonly firstLine: number;
  private readonly lastDrawn: number;
  /** Half-dot where the burst gate opens; the line counter steps there. */
  private readonly burst: number;
  private readonly hblEnd: number;
  private readonly vblStart: number;
  /** End of vertical blanking, which on NTSC is in the next frame. */
  private readonly vblEnd: number;
  private readonly slaveStart: number;

  /** Characters (singles, then rows of four) and sprites being drawn. */
  private readonly charOn = new Uint8Array(CHARACTERS);
  private readonly spriteOn = new Uint8Array(4);
  private readonly spriteLine = new Uint8Array(4);

  /** What is on each half-dot of this line. */
  private readonly mask: Uint8Array;
  /** The sprites of normal size among them. */
  private readonly small: Uint8Array;
  /** The character whose cell is on each half-dot, its blank dots included. */
  private readonly owner: Uint8Array;

  constructor(private readonly timing: VideopacTiming, private readonly second: SecondPicture | null = null) {
    this.ntsc = timing.ntsc;
    this.perLine = timing.halfDotsPerLine;
    this.lines = timing.linesPerFrame;
    this.firstLine = this.ntsc ? NTSC_FIRST_LINE : PAL_FIRST_LINE;
    this.lastDrawn = second?.lastLine ?? LAST_LINE;
    this.height = this.lastDrawn + 1 - this.firstLine;
    this.burst = this.ntsc ? 413 : 414;
    this.hblEnd = this.ntsc ? 453 : 454;
    this.vblStart = LAST_LINE * this.perLine + HBL_START;
    this.vblEnd = this.ntsc ? timing.frame + HBL_START : (this.lines - 1) * this.perLine + HBL_START;
    this.slaveStart = this.ntsc ? Infinity : VDC_LINES * this.perLine + HBL_START;
    this.sound = new VdcSound(timing.cpuHz * timing.halfDotsPerCycle, this.perLine);
    this.sound.onPlayed = () => this.soundPlayed();
    this.dots = new Uint8Array(this.width * this.height);
    this.pixels = new Uint8Array(this.width * this.height * 4);
    this.rgba = new Uint32Array(this.pixels.buffer);
    this.mask = new Uint8Array(this.perLine);
    this.small = new Uint8Array(this.perLine);
    this.owner = new Uint8Array(this.perLine).fill(NO_OWNER);
    this.schedule();
  }

  /** Power-on, with the beam at the top left at half-dot `now`. */
  reset(now: number): void {
    this.regs.fill(0);
    this.irq = false;
    this.status = 0;
    this.collided = 0;
    this.latchedX = 0;
    this.latchedY = 0;
    this.charOn.fill(0);
    this.spriteOn.fill(0);
    this.dots.fill(0);
    this.frameStart = now;
    this.line = 0;
    this.h = 0;
    this.sound.reset(now);
    this.schedule();
    this.present();
  }

  // ── Snapshots ────────────────────────────────────────────────────────────

  /** Everything but the palette, which is the machine's, and the shapes, which
   *  are the chip's. The masks last for one line, and a snapshot is taken in
   *  blanking. */
  saveState(w: StateWriter): void {
    w.raw(this.regs);
    w.bool(this.bright);
    w.bool(this.irq);
    w.u8(this.status); w.u8(this.collided); w.u8(this.latchedX); w.u8(this.latchedY);
    w.f64(this.frameStart);
    w.u16(this.line); w.u16(this.h);
    w.raw(this.charOn); w.raw(this.spriteOn); w.raw(this.spriteLine);
    w.u32(this.frames);
    w.raw(this.dots);
    this.sound.saveState(w);
  }

  loadState(r: StateReader): void {
    r.rawInto(this.regs);
    this.bright = r.bool();
    this.irq = r.bool();
    this.status = r.u8(); this.collided = r.u8(); this.latchedX = r.u8(); this.latchedY = r.u8();
    this.frameStart = r.f64();
    this.line = r.u16(); this.h = r.u16();
    r.rawInto(this.charOn); r.rawInto(this.spriteOn); r.rawInto(this.spriteLine);
    this.frames = r.u32();
    r.rawInto(this.dots);
    this.sound.loadState(r);
    this.schedule();
    this.present();
  }

  // ── Timing ───────────────────────────────────────────────────────────────

  private schedule(): void {
    const at = this.line * this.perLine + this.h;
    const next = at < this.vblStart ? this.vblStart
      : at < this.slaveStart && this.slaveStart !== Infinity ? this.slaveStart
        : this.timing.frame + this.vblStart;
    this.nextEvent = this.frameStart + next;
    if (this.soundIrqOn) this.nextEvent = Math.min(this.nextEvent, this.sound.nextLine);
    if (this.externalIrqOn) this.nextEvent = Math.min(this.nextEvent, this.frameStart + at + this.perLine);
  }

  /** The Philips service cartridge expects the 8245 to interrupt when a pattern
   *  has been played through. Tests on an 8244 found that it never does. */
  private get soundIrqOn(): boolean { return !this.ntsc && (this.regs[0xA0] & CTRL_SOUND_IRQ) !== 0; }

  private get externalIrqOn(): boolean {
    return this.second !== null && (this.regs[0xA0] & CTRL_EXTERNAL_IRQ) !== 0;
  }

  private soundPlayed(): void {
    if (!this.soundIrqOn) return;
    this.status |= STAT_SOUND;
    this.irq = true;
  }

  /** The HBL and VBL pins ORed, as the board puts them on T1, at half-dot
   *  `now`. The chip need not have been run that far. */
  blanking(now: number): boolean {
    let at = now - this.frameStart;
    if (at >= this.timing.frame) at -= this.timing.frame;
    if (at >= this.vblStart && at < this.vblEnd) return true;
    if (at < HBL_START && this.ntsc) return true;
    const h = at % this.perLine;
    return h >= HBL_START && h < this.hblEnd;
  }

  /** The line counter as $A4 shows it: it steps at the burst gate, and goes back
   *  to 0 when blanking ends, so it is still counting through the first line. */
  private beamY(): number {
    const line = this.line === 0 && this.h < HBL_START ? VDC_LINES : this.line;
    return Math.min(this.h >= this.burst ? line + 1 : line, VDC_LINES) & 0xFF;
  }

  private beamX(): number { return this.h >> 1; }

  /** Draw up to (not including) half-dot `now`. */
  runTo(now: number): void {
    let left = now - this.frameStart - (this.line * this.perLine + this.h);
    while (left > 0) {
      const { h, line } = this;
      if (h === 0) this.beginLine();
      // Stop at the start of blanking, where VBL changes.
      const stop = h < HBL_START ? HBL_START : this.perLine;
      const to = Math.min(h + left, stop);
      if (h < HBL_START) this.draw(h, to);
      left -= to - h;
      this.h = to;
      if (to === HBL_START) this.vblChanges(line);
      if (to === this.perLine) this.nextLine();
    }
    if (this.soundIrqOn) {
      this.sound.runTo(now);
      this.schedule();
    } else if (this.externalIrqOn) {
      this.schedule();
    }
  }

  private vblChanges(line: number): void {
    if (line === LAST_LINE) {
      this.status |= STAT_VBLANK;
      this.irq = true;
      this.onVblRise(false);
      this.schedule();
    } else if (line === VDC_LINES && !this.ntsc) {
      this.onVblRise(true);
      this.schedule();
    }
  }

  private nextLine(): void {
    this.h = 0;
    if (++this.line < this.lines) return;
    this.line = 0;
    this.frameStart += this.timing.frame;
    this.schedule();
    this.present();
    this.frames++;
  }

  private present(): void {
    const { dots, rgba, palette } = this;
    for (let i = 0; i < dots.length; i++) rgba[i] = palette[dots[i]];
  }

  // ── Registers ────────────────────────────────────────────────────────────

  /** The register an address reaches. The X and Y of a row of four exist once
   *  and answer in all four characters; $B0 to $BF repeat $A0 to $AF. */
  private static decode(addr: number): number {
    if ((addr & 0xC2) === 0x40) return addr & 0xF3;
    if ((addr & 0xF0) === 0xB0) return addr & 0xEF;
    return addr & 0xFF;
  }

  /** The chip is using these registers itself, so the CPU cannot reach them.
   *  Sprite shapes, $80 to $9F, are always open. */
  private locked(reg: number): boolean {
    const control = this.regs[0xA0];
    return reg < 0x80 ? (control & CTRL_DISPLAY) !== 0 : reg >= 0xC0 && (control & CTRL_GRID) !== 0;
  }

  private value(reg: number): number {
    switch (reg) {
      case 0xA1: {
        const showing = this.h >= STAT_DISPLAY_FROM && this.h < this.burst && this.line <= LAST_LINE;
        return this.status | (showing ? STAT_DISPLAY : 0) | (this.regs[0xA0] & CTRL_STROBE);
      }
      case 0xA2: return this.collided;
      case 0xA4: return this.regs[0xA0] & CTRL_STROBE ? this.beamY() : this.latchedY;
      case 0xA5: return this.regs[0xA0] & CTRL_STROBE ? this.beamX() : this.latchedX;
      // Write only: sprite colours, the grid colour and the sound pattern.
      case 0x02: case 0x06: case 0x0A: case 0x0E:
      case 0xA3: case 0xA7: case 0xA8: case 0xA9: return 0;
      default: return this.locked(reg) ? 0 : this.regs[reg];
    }
  }

  read(addr: number, now: number): number {
    this.runTo(now);
    const reg = Vdc.decode(addr);
    const value = this.value(reg);
    if (reg === 0xA1) {
      this.status = 0;
      this.irq = false;
    } else if (reg === 0xA2) {
      this.collided = 0;
    }
    return value;
  }

  /** Read for the debugger, clearing nothing. */
  peek(addr: number): number { return this.value(Vdc.decode(addr)); }

  write(addr: number, val: number, now: number): void {
    this.runTo(now);
    const reg = Vdc.decode(addr);
    if (this.locked(reg)) return;
    if (reg < 0x10) {
      if ((reg & 3) !== 3) this.regs[reg] = val;
    } else if (reg < 0x80) {
      // Bit 0 of a character's Y and the top half of its colour are not there.
      const part = reg & 3;
      this.regs[reg] = part === 0 ? val & 0xFE : part === 3 ? val & 0x0F : val;
    } else if (reg === 0xA0) {
      if ((this.regs[0xA0] & CTRL_STROBE) !== 0 && (val & CTRL_STROBE) === 0) {
        this.latchedX = this.beamX();
        this.latchedY = this.beamY();
      }
      this.sound.runTo(now);
      const turnedOn = (val & ~this.regs[0xA0] & CTRL_DISPLAY) !== 0;
      this.regs[0xA0] = val;
      if (turnedOn) this.startObjects();
      this.schedule();
    } else if (reg >= 0xA7 && reg <= 0xAA) {
      this.regs[reg] = reg === 0xAA ? val & 0xBF : val;
      this.sound.write(reg, val, now);
    } else if (reg < 0xA0 || reg === 0xA2 || reg === 0xA3) {
      this.regs[reg] = val;
    } else if (reg >= 0xC0 && reg <= 0xC8) {
      this.regs[reg] = val;
    } else if (reg >= 0xD0 && reg <= 0xD8) {
      this.regs[reg] = val & 1;
    } else if (reg >= 0xE0 && reg <= 0xE9) {
      this.regs[reg] = val;
    }
  }

  // ── Objects ──────────────────────────────────────────────────────────────

  /** Registers of character `i`: a single, or the first of a row of four. */
  private static charBase(i: number): number {
    return i < SINGLES ? 0x10 + i * 4 : 0x40 + (i - SINGLES) * 16;
  }

  /** End and start objects for the line about to be drawn. */
  private beginLine(): void {
    this.mask.fill(0);
    this.small.fill(0);
    this.owner.fill(NO_OWNER);
    const { line, regs, charOn, spriteOn, spriteLine } = this;
    if (line > LAST_LINE) {
      charOn.fill(0);
      spriteOn.fill(0);
      return;
    }
    const on = (regs[0xA0] & CTRL_DISPLAY) !== 0;

    // A character's row lasts two lines.
    if (on && (line & 1) === 0) {
      for (let i = 0; i < CHARACTERS; i++) {
        const pointer = regs[Vdc.charBase(i) + (i < SINGLES ? 2 : 14)];
        if (charOn[i] && ((pointer + (line >> 1)) & 7) === 7) charOn[i] = 0;
      }
    }

    for (let i = 0; i < 4; i++) {
      if (spriteOn[i]) {
        const lines = regs[i * 4 + 2] & 4 ? 32 : 16;
        spriteLine[i] = (spriteLine[i] + 1) % lines;
        if (on && spriteLine[i] === 0) spriteOn[i] = 0;
      }
    }
    if (on) this.startObjects();
  }

  /** Start the objects whose Y names this line, or for a character this pair of
   *  lines. */
  private startObjects(): void {
    const { line, regs } = this;
    if (line > LAST_LINE) return;
    // The 8244 does not show a character that starts this near the top.
    if (!this.ntsc || line >= 0x0E) {
      for (let i = 0; i < CHARACTERS; i++) {
        if (regs[Vdc.charBase(i)] === (line & 0xFE)) this.charOn[i] = 1;
      }
    }
    for (let i = 0; i < 4; i++) {
      if (regs[i * 4] !== line) continue;
      this.spriteOn[i] = 1;
      this.spriteLine[i] = 0;
    }
  }

  // ── Drawing ──────────────────────────────────────────────────────────────

  /** Where this line starts in `dots`, or -1 off the picture. */
  private rowStart(): number {
    const { line } = this;
    return line > this.lastDrawn || line < this.firstLine ? -1 : (line - this.firstLine) * this.width;
  }

  /** Draw half-dots `from` to `to` of this line. */
  private draw(from: number, to: number): void {
    const { line, second } = this;
    if (line > this.lastDrawn) return;
    const at = this.rowStart();
    second?.runTo(this.frameStart + line * this.perLine + to);
    if (line > LAST_LINE) {
      // This chip is black in its blanking.
      this.dots.fill(0, at + from, at + to);
      second?.mix(this.dots, at, from, to);
      return;
    }
    const control = this.regs[0xA0];
    if (at >= 0) {
      const c = this.regs[0xA3];
      // Background: bit 5 red, bit 4 green, bit 3 blue.
      const back = ((c >> 5) & 1) | ((c >> 3) & 2) | ((c >> 1) & 4) | (this.bright ? 8 : 0);
      this.dots.fill(back, at + from, at + to);
    }
    if (control & CTRL_GRID) this.drawGrid(from, to, at);
    if (control & CTRL_DISPLAY) {
      this.drawCharacters(from, to, at);
      this.drawSprites(from, to, at);
    }
    if (second) this.touchSecond(second, from, to);
    if (control & CTRL_DISPLAY) this.collide(from, to);
    if (at >= 0) second?.mix(this.dots, at, from, to);
  }

  /** Collisions with the picture on the CX input, over a span just drawn. */
  private touchSecond(second: SecondPicture, from: number, to: number): void {
    const { mask } = this;
    let touched = 0;
    for (let h = from; h < to; h++) if (mask[h] !== 0 && second.touches(h)) touched |= mask[h];
    if (touched === 0) return;
    const watch = this.regs[0xA2];
    if (watch & touched) this.collided |= M_EXTERNAL;
    if (watch & M_EXTERNAL) this.collided |= touched;
    if (this.externalIrqOn) {
      this.status |= STAT_EXTERNAL;
      this.irq = true;
    }
  }

  /** Put part of the grid on half-dots `a` to `b`, clipped to the span. */
  private gridBar(from: number, to: number, a: number, b: number, bit: number, at: number, colour: number): void {
    const lo = Math.max(from, a), hi = Math.min(to, b);
    if (lo >= hi) return;
    for (let h = lo; h < hi; h++) this.mask[h] |= bit;
    if (at >= 0) this.dots.fill(colour, at + lo, at + hi);
  }

  private drawGrid(from: number, to: number, at: number): void {
    const y = this.line - GRID_Y;
    const cell = Math.floor(y / CELL_H);
    if (y < 0 || cell > 8) return;
    const { regs } = this;
    const c = regs[0xA3];
    // Grid: bit 6 bright, bit 2 red, bit 1 green, bit 0 blue.
    const colour = ((c >> 2) & 1) | (c & 2) | ((c << 2) & 4) | ((c & 0x40) || this.bright ? 8 : 0);
    const x = (i: number): number => (GRID_X + i * CELL_W) * 2;

    if (y % CELL_H < 3) {
      for (let i = 0; i < 9; i++) {
        const on = cell === 8 ? regs[0xD0 + i] & 1 : (regs[0xC0 + i] >> cell) & 1;
        if (on) this.gridBar(from, to, x(i), x(i) + (CELL_W + 2) * 2, M_GRID_H, at, colour);
      }
      if (regs[0xA0] & CTRL_DOTS) {
        for (let i = 0; i < 10; i++) this.gridBar(from, to, x(i), x(i) + 4, M_GRID_H, at, colour);
      }
    }
    if (cell < 8) {
      const width = regs[0xA0] & CTRL_FILL ? CELL_W * 2 : 4;
      for (let i = 0; i < 10; i++) {
        if ((regs[0xE0 + i] >> cell) & 1) this.gridBar(from, to, x(i), x(i) + width, M_GRID_V, at, colour);
      }
    }
  }

  private drawCharacters(from: number, to: number, at: number): void {
    // The highest-numbered character keeps a dot it shares with another. (Real
    // chips glitch where characters overlap; see the plan, §10.)
    for (let i = CHARACTERS - 1; i >= 0; i--) {
      if (!this.charOn[i]) continue;
      const base = Vdc.charBase(i);
      const x = (this.regs[base + 1] + OBJECT_X) * 2;
      if (i < SINGLES) {
        this.drawCharacter(from, to, at, base, x, i);
      } else {
        for (let j = 0; j < 4; j++) this.drawCharacter(from, to, at, base + j * 4, x + j * 32, i);
      }
    }
  }

  private drawCharacter(from: number, to: number, at: number, base: number, x: number, id: number): void {
    const lo = Math.max(from, x), hi = Math.min(to, x + 16);
    if (lo >= hi) return;
    const { regs, mask, owner } = this;
    const attr = regs[base + 3];
    const shape = this.charset[(regs[base + 2] + ((attr & 1) << 8) + (this.line >> 1)) & 0x1FF];
    const colour = 8 | ((attr >> 1) & 7);
    for (let h = lo; h < hi; h++) {
      if (owner[h] === NO_OWNER) owner[h] = id;
      else this.status |= STAT_OVERLAP;
      if (((shape << ((h - x) >> 1)) & 0x80) === 0 || (mask[h] & M_CHAR) !== 0) continue;
      mask[h] |= M_CHAR;
      if (at >= 0) this.dots[at + h] = colour;
    }
  }

  private drawSprites(from: number, to: number, at: number): void {
    const { regs, mask, small } = this;
    for (let i = 3; i >= 0; i--) {
      if (!this.spriteOn[i]) continue;
      const attr = regs[i * 4 + 2];
      const zoom = (attr >> 2) & 1;
      const row = this.spriteLine[i] >> (1 + zoom);
      const shape = regs[0x80 + i * 8 + row];
      // Half a dot (a whole one when doubled) to the right: bit 0 for every
      // row, bit 1 to swap that on the even rows.
      const shift = (attr & 1) ^ (((attr >> 1) & 1) & ((row & 1) ^ 1));
      const x = (regs[i * 4 + 1] + OBJECT_X) * 2 + (shift << zoom);
      const lo = Math.max(from, x), hi = Math.min(to, x + (16 << zoom));
      const colour = 8 | ((attr >> 3) & 7);
      const bit = 1 << i;
      for (let h = lo; h < hi; h++) {
        if (((shape >> ((h - x) >> (1 + zoom))) & 1) === 0) continue;
        mask[h] |= bit;
        if (!zoom) small[h] |= bit;
        if (at >= 0) this.dots[at + h] = colour;
      }
    }
  }

  /**
   * Collisions over a span just drawn. $A2 as written picks the objects to
   * watch; what it reads back is every object that touched one of them.
   *
   * A character also touches the grid or a sprite that ends on the half-dot to
   * its left, and so does a sprite of normal size the grid.
   */
  private collide(from: number, to: number): void {
    const watch = this.regs[0xA2];
    if (watch === 0) return;
    const { mask, small } = this;
    let hit = this.collided;
    let before = from > 0 ? mask[from - 1] : 0;
    for (let h = from; h < to; h++) {
      const here = mask[h];
      const objects = here & ~M_GRID;
      if (objects !== 0) {
        if (watch & here & M_GRID) hit |= objects;
        const watched = watch & objects;
        if (watched !== 0) {
          hit |= here & M_GRID;
          // One watched object is touched by the others, not by itself.
          hit |= (watched & (watched - 1)) !== 0 ? objects : objects & ~watched;
        }
        if (here & M_CHAR) {
          const beside = before & (M_GRID | M_SPRITES);
          if (watch & beside) hit |= M_CHAR;
          if (watch & M_CHAR) hit |= beside;
        }
        if (small[h] !== 0) {
          const beside = before & M_GRID;
          if (watch & beside) hit |= small[h];
          if (watch & small[h]) hit |= beside;
        }
      }
      before = here;
    }
    this.collided = hit;
  }
}
