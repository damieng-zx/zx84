/**
 * The TIA, the 2600's video and sound chip. The moving objects are in
 * tia-objects.ts and the sound in tia-sound.ts; here are the beam, the playfield,
 * HMOVE, the colours, the collisions and the input pins.
 *
 * The chip has no picture memory. It draws the beam's present colour clock from
 * whatever its registers hold, and the program rewrites them as the beam goes.
 * So nothing is drawn until something needs it: `advance` brings the picture up
 * to a colour clock, and a write first advances to the clock it lands on.
 *
 * Time is in colour clocks, three to a CPU cycle, on the CPU's cycle count. A
 * write takes effect as its cycle ends, so one on cycle n lands at 3 x (n + 1).
 * How long after that it shows depends on the register: see `SHOWS_AFTER`.
 *
 * Within a colour clock the chip's order is: the counters' extra clocks, then
 * the missiles' and ball's pixels, then the objects' own tick, then the
 * players' pixels, then the collisions.
 */

import { BLANK_CLOCKS, CLOCKS_PER_LINE, PICTURE_WIDTH, type TvTiming } from './constants.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { Player, Shot } from './tia-objects.ts';
import { TiaSound } from './tia-sound.ts';

/** Write registers, by address lines A5-A0. */
export const VSYNC = 0x00, VBLANK = 0x01, WSYNC = 0x02, RSYNC = 0x03;
export const NUSIZ0 = 0x04, NUSIZ1 = 0x05;
export const COLUP0 = 0x06, COLUP1 = 0x07, COLUPF = 0x08, COLUBK = 0x09, CTRLPF = 0x0A;
export const REFP0 = 0x0B, REFP1 = 0x0C;
export const PF0 = 0x0D, PF1 = 0x0E, PF2 = 0x0F;
export const RESP0 = 0x10, RESP1 = 0x11, RESM0 = 0x12, RESM1 = 0x13, RESBL = 0x14;
export const AUDC0 = 0x15, AUDV1 = 0x1A;
export const GRP0 = 0x1B, GRP1 = 0x1C, ENAM0 = 0x1D, ENAM1 = 0x1E, ENABL = 0x1F;
export const HMP0 = 0x20, HMP1 = 0x21, HMM0 = 0x22, HMM1 = 0x23, HMBL = 0x24;
export const VDELP0 = 0x25, VDELP1 = 0x26, VDELBL = 0x27, RESMP0 = 0x28, RESMP1 = 0x29;
export const HMOVE = 0x2A, HMCLR = 0x2B, CXCLR = 0x2C;

/** VSYNC, VBLANK, ENAxx and RESMPx: the bit that turns each on. */
const ON = 0x02;
/** CTRLPF: mirror the right half, colour the halves like the players, and put
 *  the playfield and ball in front of them. */
const REFLECT = 0x01, SCORE = 0x02, IN_FRONT = 0x04;
/** REFPx and VDELxx: their one bit. */
const REFLECT_PLAYER = 0x08, DELAY = 0x01;
/** VBLANK: ground the four paddle pins, and hold a press of either trigger. */
const DUMP = 0x80, LATCH = 0x40;
/** Read registers INPT0-INPT3, the paddles, and INPT4 and INPT5, the triggers. */
const INPT0 = 0x08, INPT4 = 0x0C, INPT5 = 0x0D;
/** A paddle pin with nothing to charge it. */
export const NEVER = Infinity;

const PIXELS_PER_CELL = 4;
const CELLS_PER_HALF = 20;

/**
 * Colour clocks from a write landing to the first clock drawn with it. The
 * playfield is sampled at the start of each of its cells, so a new value shows
 * in the first cell that starts then or later.
 *
 * No entry may exceed 3: writes are a CPU cycle or more apart, so each has
 * shown before the next lands and one waiting write is all there can be.
 */
const SHOWS_AFTER = new Uint8Array(64);
/** From the schematic: a cell is sampled two clocks before it appears. */
SHOWS_AFTER[PF0] = SHOWS_AFTER[PF1] = SHOWS_AFTER[PF2] = 2;
/** Taken to go with the playfield bits; no source gives it. */
SHOWS_AFTER[CTRLPF] = 2;
/** The objects' registers are read as each clock's pixel is made. */
for (const reg of [
  VBLANK, NUSIZ0, NUSIZ1, REFP0, REFP1, GRP0, GRP1, ENAM0, ENAM1, ENABL,
  VDELP0, VDELP1, VDELBL, RESMP0, RESMP1,
]) SHOWS_AFTER[reg] = 1;
/** Colours: 0, the next pixel. ASSUMED; no source gives it. */

/** From an RSYNC landing to the start of the new line's blanking (Atari's
 *  timing sheet). */
const RSYNC_TO_BLANK = 9;

/** Blanking lasts this much longer on a line with an HMOVE. */
const COMB_END = BLANK_CLOCKS + 8;
/** A strobe holds an object's counter for this long. */
const STROBE_CLOCKS = 2;

/** What is lit on a clock, one bit each. */
const P0 = 1, M0 = 2, P1 = 4, M1 = 8, BL = 16, PF = 32;

/** The pairs behind D7 and D6 of the collision registers, CXM0P to CXPPMM. */
const COLLISION_PAIRS: readonly (readonly [number, number])[] = [
  [M0 | P1, M0 | P0], [M1 | P0, M1 | P1], [P0 | PF, P0 | BL], [P1 | PF, P1 | BL],
  [M0 | PF, M0 | BL], [M1 | PF, M1 | BL], [BL | PF, 0], [P0 | P1, M0 | M1],
];
/** The latches each set of lit objects sets, two bits a register. */
const COLLISIONS = new Uint16Array(64);
for (let lit = 0; lit < 64; lit++) {
  COLLISION_PAIRS.forEach(([d7, d6], reg) => {
    if ((lit & d7) === d7) COLLISIONS[lit] |= 2 << (2 * reg);
    if (d6 !== 0 && (lit & d6) === d6) COLLISIONS[lit] |= 1 << (2 * reg);
  });
}

/** Colour registers, in the order of `shownColors`. */
const FROM_BACKGROUND = 0, FROM_PLAYFIELD = 1, FROM_P1 = 2, FROM_P0 = 3;
/** The ways the playfield can be shown, one table of 64 each in `FRONT`. */
const BEHIND = 0, SCORE_LEFT = 64, SCORE_RIGHT = 128, AHEAD = 192;
/** Which colour register shows for each set of lit objects. */
const FRONT = new Uint8Array(256);
for (let lit = 0; lit < 64; lit++) {
  const field = (lit & (PF | BL)) !== 0;
  const behind = (left: number, right: number): number =>
    (lit & (P0 | M0 | left)) !== 0 ? FROM_P0
      : (lit & (P1 | M1 | right)) !== 0 ? FROM_P1
        : field ? FROM_PLAYFIELD : FROM_BACKGROUND;
  FRONT[BEHIND + lit] = behind(0, 0);
  FRONT[SCORE_LEFT + lit] = behind(PF, 0);
  FRONT[SCORE_RIGHT + lit] = behind(0, PF);
  FRONT[AHEAD + lit] = field ? FROM_PLAYFIELD : behind(0, 0);
}

const BLACK = 0xFF000000;

/** The PF0-PF2 bits as one number, bit 0 the leftmost of the 20 cells. PF0 and
 *  PF2 are shown low bit first and PF1 high bit first. */
function playfieldBits(pf0: number, pf1: number, pf2: number): number {
  let middle = 0;
  for (let i = 0; i < 8; i++) if ((pf1 & (0x80 >> i)) !== 0) middle |= 1 << i;
  return (pf0 >> 4) | (middle << 4) | (pf2 << 12);
}

export class Tia {
  /** The registers as last written, whether or not they show yet. */
  readonly regs = new Uint8Array(64);
  /** The shown part of the frame, one word per pixel. */
  picture: Uint32Array;
  readonly sound: TiaSound;

  /** Drawn up to (not including) this colour clock. */
  private clock = 0;
  /** The colour clocks the present line began and will end at. */
  private lineStart = 0;
  private lineEnd = CLOCKS_PER_LINE;
  /** When an RSYNC will restart the line, or -1. */
  private rsyncAt = -1;
  /** The present line, counted from the top of the frame. */
  private row = 0;

  /** A written register still to show, and when. */
  private waitingReg = -1;
  private waitingAt = 0;

  // What the registers mean, as it shows now.
  private playfield = 0;
  private reflect = false;
  /** The part of `FRONT` in use on each half of the line. */
  private frontLeft = BEHIND;
  private frontRight = BEHIND;
  private blanked = false;
  private syncing = false;
  private readonly shownColors = new Uint32Array(4);
  /** The playfield cell being drawn. */
  private cellOn = false;

  readonly p0 = new Player();
  readonly p1 = new Player();
  readonly m0 = new Shot(false);
  readonly m1 = new Shot(false);
  readonly ball = new Shot(true);
  /** GRP0, GRP1 and ENABL are two latches each: writing GRP1 copies the first
   *  of GRP0 and ENABL into the second, and writing GRP0 that of GRP1. */
  private readonly graphics = { new0: 0, old0: 0, new1: 0, old1: 0, newBall: false, oldBall: false };
  /** The collision latches, two bits a register. */
  private collisions = 0;
  /** Objects just strobed, whose counters are held until this clock. */
  private held = 0;
  private heldUntil = 0;

  // HMOVE. The strobe makes one pulse of the line's own four-clock logic. That
  // sets every object's latch and starts a count, and an object gets an extra
  // clock every four until the count matches its HM register.
  private hblank = true;
  /** This line's blanking lasts eight clocks longer. */
  private comb = false;
  private strobed = false;
  private pulse = false;
  private nextPulse = false;
  private count = 0;
  private nextCount = 0;
  /** Objects still getting extra clocks. */
  private extra = 0;
  private nextExtra = 0;
  /** Any of the above is under way. */
  private moving = false;

  /** The program turned the vertical sync on: the start of the line it did so
   *  on, or -1. The machine takes it and sets it back. */
  syncLineStart = -1;
  /** The program wrote WSYNC: the colour clock the CPU may go on at, or -1.
   *  The machine takes it and sets it back. */
  cpuHeldUntil = -1;

  // The input pins.
  /** The triggers pressed now, and pressed since they were set to latch: bit 0
   *  is INPT4 and bit 1 INPT5. */
  private triggers = 0;
  private latched = 0;
  /** Colour clocks each paddle pin takes to charge once it is let go. */
  readonly chargeClocks = [NEVER, NEVER, NEVER, NEVER];
  /** When the paddle pins were let go, or -1 while they are grounded. */
  private chargingFrom = 0;

  constructor(private timing: TvTiming, private colors: Uint32Array) {
    this.picture = new Uint32Array(PICTURE_WIDTH * timing.height);
    this.sound = new TiaSound(this.regs, timing.clockHz);
    this.reset(0);
  }

  /** Become the chip made for another TV standard. */
  setStandard(timing: TvTiming, colors: Uint32Array): void {
    this.timing = timing;
    this.colors = colors;
    this.picture = new Uint32Array(PICTURE_WIDTH * timing.height).fill(BLACK);
    this.sound.setClock(timing.clockHz);
    for (const reg of [COLUP0, COLUP1, COLUPF, COLUBK]) this.show(reg);
  }

  /** Power on, with the beam at the top of a frame at colour clock `clock`. */
  reset(clock: number): void {
    this.regs.fill(0);
    this.picture.fill(BLACK);
    this.clock = this.lineStart = clock;
    this.lineEnd = clock + CLOCKS_PER_LINE;
    this.rsyncAt = this.waitingReg = this.syncLineStart = this.cpuHeldUntil = -1;
    this.row = 0;
    this.cellOn = false;
    for (const object of [this.p0, this.p1, this.m0, this.m1, this.ball]) object.reset();
    Object.assign(this.graphics, { new0: 0, old0: 0, new1: 0, old1: 0, newBall: false, oldBall: false });
    this.collisions = this.held = this.heldUntil = 0;
    this.hblank = true;
    this.comb = this.strobed = this.pulse = this.nextPulse = this.moving = false;
    this.count = this.nextCount = this.extra = this.nextExtra = 0;
    this.latched = 0;
    this.chargingFrom = clock;
    this.sound.reset(clock);
    for (let reg = 0; reg < 64; reg++) this.show(reg);
  }

  // ── Frame ────────────────────────────────────────────────────────────────

  /** The colour clock the beam's line began at. */
  get lineStartClock(): number { return this.lineStart; }
  /** The beam's line, counted from the top of the frame. */
  get line(): number { return this.row; }

  /** The line the beam is on is the first of a new frame. */
  beginFrame(): void { this.row = 0; }

  /** The frame ended where the beam's line began: what is below was not drawn. */
  endFrame(): void {
    const drawn = Math.max(0, this.row - this.timing.firstLine);
    if (drawn < this.timing.height) this.picture.fill(BLACK, drawn * PICTURE_WIDTH);
  }

  // ── Bus ──────────────────────────────────────────────────────────────────

  /** A write to register `reg` landing at colour clock `at`. */
  write(reg: number, value: number, at: number): void {
    reg &= 0x3F;
    this.advance(at);
    if (this.waitingReg >= 0) this.showWaiting();   // only a debugger writes twice in a cycle
    if (reg >= AUDC0 && reg <= AUDV1) this.sound.advanceTo(at);
    const before = this.regs[reg];
    this.regs[reg] = value;
    switch (reg) {
      case VSYNC:
        if ((value & ON) !== 0 && (before & ON) === 0) this.syncLineStart = this.lineStart;
        break;
      case VBLANK:
        this.latched = (value & LATCH) !== 0 ? this.latched | this.triggers : 0;
        if ((value & DUMP) !== 0) this.chargingFrom = -1;
        else if (this.chargingFrom < 0) this.chargingFrom = at;
        break;
      case WSYNC:
        // A write landing just as a line ends has nothing to wait for.
        this.cpuHeldUntil = this.clock === this.lineStart ? this.clock : this.lineEnd;
        return;
      case RSYNC:
        this.rsyncAt = this.clock + RSYNC_TO_BLANK;
        if (this.rsyncAt < this.lineEnd) this.lineEnd = this.rsyncAt;
        return;
      case RESP0: this.strobeObject(this.p0, P0); return;
      case RESP1: this.strobeObject(this.p1, P1); return;
      case RESM0: this.strobeObject(this.m0, M0); return;
      case RESM1: this.strobeObject(this.m1, M1); return;
      case RESBL: this.strobeObject(this.ball, BL); return;
      case HMOVE: this.strobed = this.moving = true; return;
      case HMCLR: this.regs.fill(0, HMP0, HMBL + 1); return;
      case CXCLR: this.collisions = 0; return;
    }
    const delay = SHOWS_AFTER[reg];
    if (delay === 0) { this.show(reg); return; }
    this.waitingReg = reg;
    this.waitingAt = this.clock + delay;
  }

  private strobeObject(object: Player | Shot, bit: number): void {
    object.strobe();
    this.held = bit;
    this.heldUntil = this.clock + STROBE_CLOCKS;
  }

  /** The two bits the chip drives for read register `reg` (A3-A0), D7 and D6,
   *  as the picture stands: a read that is to be exact advances it first. */
  read(reg: number): number {
    reg &= 0x0F;
    if (reg < COLLISION_PAIRS.length) return ((this.collisions >> (2 * reg)) & 3) << 6;
    if (reg === INPT4 || reg === INPT5) {
      return ((this.triggers | this.latched) >> (reg - INPT4)) & 1 ? 0 : 0x80;
    }
    if (reg > INPT5 || this.chargingFrom < 0) return 0;
    return this.clock - this.chargingFrom >= this.chargeClocks[reg - INPT0] ? 0x80 : 0;
  }

  /** The two trigger pins from now on, bit 0 INPT4 and bit 1 INPT5, 1 = pressed. */
  setTriggers(pressed: number): void {
    this.triggers = pressed;
    if ((this.regs[VBLANK] & LATCH) !== 0) this.latched |= pressed;
  }

  private showWaiting(): void {
    const reg = this.waitingReg;
    this.waitingReg = -1;
    this.show(reg);
  }

  /** Have the picture follow register `reg` from here on. */
  private show(reg: number): void {
    const { regs, colors, graphics } = this;
    const value = regs[reg];
    switch (reg) {
      case VSYNC: this.syncing = (value & ON) !== 0; break;
      case VBLANK: this.blanked = (value & ON) !== 0; break;
      case COLUP0: this.shownColors[FROM_P0] = colors[value >> 1]; break;
      case COLUP1: this.shownColors[FROM_P1] = colors[value >> 1]; break;
      case COLUPF: this.shownColors[FROM_PLAYFIELD] = colors[value >> 1]; break;
      case COLUBK: this.shownColors[FROM_BACKGROUND] = colors[value >> 1]; break;
      case CTRLPF: {
        this.reflect = (value & REFLECT) !== 0;
        const ahead = (value & IN_FRONT) !== 0, score = (value & SCORE) !== 0;
        this.frontLeft = ahead ? AHEAD : score ? SCORE_LEFT : BEHIND;
        this.frontRight = ahead ? AHEAD : score ? SCORE_RIGHT : BEHIND;
        this.ball.width = 1 << ((value >> 4) & 3);
        break;
      }
      case PF0: case PF1: case PF2:
        this.playfield = playfieldBits(regs[PF0], regs[PF1], regs[PF2]);
        break;
      case NUSIZ0: this.sizes(this.p0, this.m0, value); break;
      case NUSIZ1: this.sizes(this.p1, this.m1, value); break;
      case REFP0: this.p0.reflected = (value & REFLECT_PLAYER) !== 0; break;
      case REFP1: this.p1.reflected = (value & REFLECT_PLAYER) !== 0; break;
      case GRP0: graphics.new0 = value; graphics.old1 = graphics.new1; this.latchGraphics(); break;
      case GRP1:
        graphics.new1 = value;
        graphics.old0 = graphics.new0;
        graphics.oldBall = graphics.newBall;
        this.latchGraphics();
        break;
      case ENABL: graphics.newBall = (value & ON) !== 0; this.latchGraphics(); break;
      case VDELP0: case VDELP1: case VDELBL: this.latchGraphics(); break;
      case ENAM0: this.m0.enabled = (value & ON) !== 0; break;
      case ENAM1: this.m1.enabled = (value & ON) !== 0; break;
      case RESMP0: this.m0.locked = (value & ON) !== 0; break;
      case RESMP1: this.m1.locked = (value & ON) !== 0; break;
    }
  }

  private sizes(player: Player, missile: Shot, nusiz: number): void {
    player.copies = missile.copies = nusiz & 7;
    missile.width = 1 << ((nusiz >> 4) & 3);
  }

  /** Give the players and ball the latch that each one's VDEL picks. */
  private latchGraphics(): void {
    const { regs, graphics } = this;
    this.p0.graphics = (regs[VDELP0] & DELAY) !== 0 ? graphics.old0 : graphics.new0;
    this.p1.graphics = (regs[VDELP1] & DELAY) !== 0 ? graphics.old1 : graphics.new1;
    this.ball.enabled = (regs[VDELBL] & DELAY) !== 0 ? graphics.oldBall : graphics.newBall;
  }

  // ── Drawing ──────────────────────────────────────────────────────────────

  /** Draw up to (not including) colour clock `to`. */
  advance(to: number): void {
    if (this.waitingReg >= 0 && this.waitingAt <= to) {
      this.run(this.waitingAt);
      this.showWaiting();
    }
    this.run(to);
  }

  private run(to: number): void {
    while (this.clock < to) {
      const end = Math.min(to, this.lineEnd);
      this.drawClocks(end);
      if (end === this.lineEnd) this.startLine();
    }
  }

  private startLine(): void {
    this.lineStart = this.clock;
    this.lineEnd = this.lineStart + CLOCKS_PER_LINE;
    if (this.rsyncAt >= 0) {
      if (this.rsyncAt <= this.clock) { this.rsyncAt = -1; this.sound.restartLine(this.clock); }
      else if (this.rsyncAt < this.lineEnd) this.lineEnd = this.rsyncAt;
    }
    this.row++;
    this.cellOn = false;
    this.hblank = true;
    this.comb = false;
  }

  /** Step the beam one colour clock at a time to `end`, within one line. */
  private drawClocks(end: number): void {
    const visible = this.lineStart + BLANK_CLOCKS;
    if (this.clock < visible) this.blankTo(Math.min(end, visible));
    if (this.clock >= end) return;

    const row = this.row - this.timing.firstLine;
    const shown = row >= 0 && row < this.timing.height;
    const base = row * PICTURE_WIDTH - visible;
    const { p0, p1, m0, m1, ball, picture, shownColors } = this;
    for (let clock = this.clock; clock < end; clock++) {
      const x = clock - visible;
      if (this.hblank && x === (this.comb ? COMB_END - BLANK_CLOCKS : 0)) this.hblank = false;
      const early = this.moving && (x & 1) === 0 ? this.moveClock(clock) : 0;
      if (x % PIXELS_PER_CELL === 0) this.cellOn = this.cellAt(x / PIXELS_PER_CELL);
      let lit = this.cellOn ? PF : 0;
      if (m0.lit) lit |= M0;
      if (m1.lit) lit |= M1;
      if (ball.lit) lit |= BL;
      if (!this.hblank) {
        const still = clock < this.heldUntil ? early | this.held : early;
        if ((still & P0) === 0) p0.tick();
        if ((still & P1) === 0) p1.tick();
        if ((still & M0) === 0) m0.tick();
        if ((still & M1) === 0) m1.tick();
        if ((still & BL) === 0) ball.tick();
        if (m0.locked && p0.centred) m0.strobe();
        if (m1.locked && p1.centred) m1.strobe();
      }
      if (p0.lit) lit |= P0;
      if (p1.lit) lit |= P1;
      if (this.blanked) {
        if (shown) picture[base + clock] = BLACK;
        continue;
      }
      this.collisions |= COLLISIONS[lit];
      if (shown) {
        picture[base + clock] = this.hblank || this.syncing ? BLACK
          : shownColors[FRONT[(x < PICTURE_WIDTH / 2 ? this.frontLeft : this.frontRight) + lit]];
      }
    }
    this.clock = end;
  }

  /** The blanked start of the line. The objects stand still, lit or not, except
   *  for the extra clocks of an HMOVE. */
  private blankTo(end: number): void {
    let clock = this.clock;
    for (; clock < end && this.moving; clock++) {
      if (((clock - this.lineStart) & 1) === 0) this.moveClock(clock);
      this.collide();
    }
    if (clock < end) this.collide();
    this.clock = end;
  }

  private collide(): void {
    if (this.blanked) return;
    this.collisions |= COLLISIONS[
      (this.p0.lit ? P0 : 0) | (this.p1.lit ? P1 : 0) | (this.m0.lit ? M0 : 0)
      | (this.m1.lit ? M1 : 0) | (this.ball.lit ? BL : 0)];
  }

  /**
   * An even colour clock of a line while an HMOVE is at work: one of the two
   * phases of the line's four-clock logic. Returns the objects that were given
   * an extra clock. On the visible line the two run into one another, so such an
   * object gets no tick of its own as well, only an earlier one.
   */
  private moveClock(clock: number): number {
    if (((clock - this.lineStart) & 2) === 0) {
      this.pulse = this.nextPulse;
      this.count = this.nextCount;
      this.extra = this.nextExtra;
      if (this.pulse) this.comb = true;
      this.moving = this.strobed || this.pulse || this.count !== 0 || this.extra !== 0;
      return 0;
    }
    const early = clock < this.heldUntil ? this.extra & ~this.held : this.extra;
    if (early !== 0) {
      if ((early & P0) !== 0) this.p0.tick();
      if ((early & P1) !== 0) this.p1.tick();
      if ((early & M0) !== 0) this.m0.tick();
      if ((early & M1) !== 0) this.m1.tick();
      if ((early & BL) !== 0) this.ball.tick();
      if (this.m0.locked && this.p0.centred) this.m0.strobe();
      if (this.m1.locked && this.p1.centred) this.m1.strobe();
    }
    if (this.pulse) this.strobed = false;
    this.nextPulse = this.strobed;
    this.nextCount = this.pulse || this.count !== 0 ? (this.count + 1) & 15 : 0;
    this.nextExtra = (this.pulse ? P0 | P1 | M0 | M1 | BL : this.extra) & ~this.finished();
    return early;
  }

  /** The objects whose HM register matches the count. Its top bit is upside
   *  down, so 0 is eight clocks, which make up for the longer blanking. */
  private finished(): number {
    const { regs } = this;
    const match = this.count ^ 8;
    return (regs[HMP0] >> 4 === match ? P0 : 0) | (regs[HMP1] >> 4 === match ? P1 : 0)
      | (regs[HMM0] >> 4 === match ? M0 : 0) | (regs[HMM1] >> 4 === match ? M1 : 0)
      | (regs[HMBL] >> 4 === match ? BL : 0);
  }

  /** Whether playfield cell `cell` (0-39 across the line) is on. */
  private cellAt(cell: number): boolean {
    const bit = cell < CELLS_PER_HALF ? cell
      : this.reflect ? 2 * CELLS_PER_HALF - 1 - cell : cell - CELLS_PER_HALF;
    return ((this.playfield >> bit) & 1) !== 0;
  }

  // ── State ────────────────────────────────────────────────────────────────

  /** The colour clock of its line that the picture is drawn up to. */
  get lineClock(): number { return this.clock - this.lineStart; }

  /** The pixel an object starts at as things stand, for the debugger: an HMOVE
   *  still at work will move it on. */
  pixelOf(object: Player | Shot): number {
    const { held } = this;
    const from = this.lineStart + (this.comb ? COMB_END : BLANK_CLOCKS);
    const next = this.hblank ? Math.max(this.clock, from) : this.clock;
    const isHeld = ((held & P0) !== 0 && object === this.p0) || ((held & P1) !== 0 && object === this.p1)
      || ((held & M0) !== 0 && object === this.m0) || ((held & M1) !== 0 && object === this.m1)
      || ((held & BL) !== 0 && object === this.ball);
    const wait = isHeld ? Math.max(0, this.heldUntil - next) : 0;
    const pixel = next + wait - this.lineStart - BLANK_CLOCKS - object.count + object.drawnAfter;
    return ((pixel % PICTURE_WIDTH) + PICTURE_WIDTH) % PICTURE_WIDTH;
  }

  /** The two latches of GRP0, GRP1 and ENABL, for the debugger. */
  get latches(): Readonly<typeof this.graphics> { return this.graphics; }

  /** Everything but the picture and what is on the pins. */
  saveState(w: StateWriter): void {
    const { graphics: g } = this;
    w.raw(this.regs);
    w.f64(this.clock); w.f64(this.lineStart); w.f64(this.lineEnd); w.f64(this.rsyncAt); w.i32(this.row);
    w.i32(this.waitingReg); w.f64(this.waitingAt);
    w.u32(this.playfield); w.bool(this.reflect); w.u8(this.frontLeft); w.u8(this.frontRight);
    w.bool(this.blanked); w.bool(this.syncing); w.bool(this.cellOn);
    for (const object of [this.p0, this.p1, this.m0, this.m1, this.ball]) object.saveState(w);
    w.u8(g.new0); w.u8(g.old0); w.u8(g.new1); w.u8(g.old1); w.bool(g.newBall); w.bool(g.oldBall);
    w.u16(this.collisions); w.u8(this.held); w.f64(this.heldUntil);
    w.bool(this.hblank); w.bool(this.comb); w.bool(this.strobed); w.bool(this.pulse); w.bool(this.nextPulse);
    w.u8(this.count); w.u8(this.nextCount); w.u8(this.extra); w.u8(this.nextExtra); w.bool(this.moving);
    w.u8(this.latched); w.f64(this.chargingFrom);
    this.sound.saveState(w);
  }

  loadState(r: StateReader): void {
    const { graphics: g } = this;
    r.rawInto(this.regs);
    this.clock = r.f64(); this.lineStart = r.f64(); this.lineEnd = r.f64(); this.rsyncAt = r.f64(); this.row = r.i32();
    this.waitingReg = r.i32(); this.waitingAt = r.f64();
    this.playfield = r.u32(); this.reflect = r.bool(); this.frontLeft = r.u8(); this.frontRight = r.u8();
    this.blanked = r.bool(); this.syncing = r.bool(); this.cellOn = r.bool();
    for (const object of [this.p0, this.p1, this.m0, this.m1, this.ball]) object.loadState(r);
    g.new0 = r.u8(); g.old0 = r.u8(); g.new1 = r.u8(); g.old1 = r.u8(); g.newBall = r.bool(); g.oldBall = r.bool();
    this.collisions = r.u16(); this.held = r.u8(); this.heldUntil = r.f64();
    this.hblank = r.bool(); this.comb = r.bool(); this.strobed = r.bool(); this.pulse = r.bool(); this.nextPulse = r.bool();
    this.count = r.u8() & 15; this.nextCount = r.u8() & 15; this.extra = r.u8(); this.nextExtra = r.u8(); this.moving = r.bool();
    this.latched = r.u8(); this.chargingFrom = r.f64();
    this.sound.loadState(r);
    this.syncLineStart = this.cpuHeldUntil = -1;
    // The colours show as they are written, so the registers have them.
    for (const reg of [COLUP0, COLUP1, COLUPF, COLUBK]) this.show(reg);
    this.picture.fill(BLACK);
  }
}
