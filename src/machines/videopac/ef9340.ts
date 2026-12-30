/**
 * Thomson EF9340 and EF9341: the G7400's second picture, 25 rows of 40 characters.
 *
 * The two chips work as one. The EF9340 keeps the time, reads the page memory and
 * makes the picture; the EF9341 holds the character shapes and the *mailbox*, two
 * registers called TA and TB that are all a program can reach. A write to TB (or
 * a read of it) asks for a transfer, which happens when the picture next leaves the
 * memory alone. Until then the mailbox reads as busy.
 *
 * A cell of the page holds two bytes, A and B. In a letter, A is the colour, the
 * size, blinking and reverse. In a mosaic it is both colours. A *delimiter* shows
 * as a blank, and gives the background, underlining, concealing and boxing of the
 * cells after it. The first row on the screen is a service row that does not
 * scroll.
 *
 * The page cannot change while a line is being shown, so a line is drawn in one go
 * as its first cell is fetched. One of this chip's dots is one half-dot of the
 * 8245, and times are absolute half-dots, as in `vdc.ts`.
 *
 * From Thomson's data sheet of 1981. The addressing of the RAM for the program's
 * own characters, and where the picture sits against the 8245's, are the G7400's
 * and follow MAME's `odyssey2.cpp`, read as a reference.
 */

import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { ef9340Text } from '@/ocr/ef9340.ts';
import { ef9341CharacterSet, SLICES } from './ef9341-charset.ts';

/** Register R. */
export const R_ON = 0x01;
export const R_BOXING = 0x02;
export const R_CONCEAL = 0x04;
export const R_SERVICE_ROW = 0x08;
export const R_CURSOR = 0x10;
export const R_50HZ = 0x40;
export const R_BLINK = 0x80;

/** Bit 3 of a dot in `line`: the I output, high where the page has a picture. */
export const DOT_SHOWN = 0x08;

const COLUMNS = 40;
const ROWS = 24;
const SERVICE_ROW = 31;
const CELL = 8;
const Y0_ZOOM = 0x20;

/** Attributes, in the A byte. */
const A_STABLE = 0x08;
const A_TALL = 0x10;
const A_WIDE = 0x20;
const A_REVERSE = 0x40;
const A_MOSAIC = 0x80;
/** What a delimiter's B byte turns on. */
const DEL_CONCEAL = 0x01;
const DEL_BOX = 0x02;
const DEL_UNDERLINE = 0x04;

/** The mailbox's four access modes, in bits 5 to 7 of M: each reads or writes. */
const MODE_WRITE = 0, MODE_READ = 1, MODE_WRITE_STAY = 2, MODE_READ_STAY = 3, MODE_WRITE_SLICE = 4, MODE_READ_SLICE = 5;

/** A transfer takes up to four cells' time once the memory is free. */
const TRANSFER_TIME = 4 * CELL;

const enum Request { None, Command, Data }

export interface Ef9340Placement {
  readonly halfDotsPerLine: number;
  readonly linesPerFrame: number;
  /** Half-dots in a line of the 8245's picture. */
  readonly width: number;
  /** The 8245's half-dot and line where the page starts. */
  readonly left: number;
  readonly top: number;
}

/** Where a column and row of the page are in its memory (data sheet, page 14). */
export function pageAddress(x: number, y: number): number {
  if ((y & 0x18) === 0x18) return 0x318 | ((x & 0x38) << 2) | (x & 7);
  if (x & 0x20) return 0x300 | ((y & 7) << 5) | (y & 0x18) | (x & 7);
  return (y << 5) | (x & 0x1F);
}

/** Where a slice of one of the program's own characters is in the G7400's 2K. */
function ownSliceAddress(a: number, b: number, slice: number): number {
  const at = (b & 0x1F) | ((slice & 1) << 9) | ((a & 0x80) << 3);
  return slice & 8 ? at | (b & 0x60) : at | ((slice & 6) << 4) | ((b & 0x60) << 2);
}

const isOwn = (b: number): boolean => b >= 0xA0;
const isDelimiter = (a: number, b: number): boolean => a < A_MOSAIC && (b & 0xE0) === 0x80;

/** Each of a nibble's bits twice: half a pattern at double width. */
const DOUBLED = Uint8Array.from({ length: 16 }, (_, n) =>
  [0, 1, 2, 3].reduce((out, i) => out | (((n >> i) & 1) * 3) << (i * 2), 0));

export class Ef9340 {
  /** The page: attributes, and character codes. */
  readonly attributes = new Uint8Array(0x400);
  readonly codes = new Uint8Array(0x400);
  /** The program's own characters. */
  readonly own = new Uint8Array(0x800);
  readonly charset = ef9341CharacterSet();

  /** The mailbox. */
  private ta = 0;
  private tb = 0;
  private request = Request.None;
  private doneAt = Infinity;

  /** The cursor, the access mode, the first row, and the display mode. */
  x = 0;
  y = 0;
  m = 0;
  y0 = 0;
  r = 0;

  /** The line of the 8245's picture being shown, a colour and `DOT_SHOWN` to each
   *  half-dot. */
  readonly line: Uint8Array;
  /** The next line, and the half-dot its first cell is fetched at. */
  private nextLine = 0;
  private nextLineAt = 0;

  private blinkFrames = 0;
  private blinkedOff = false;
  /** This row shows the bottom halves of tall characters, and holds some. */
  private lowerHalves = false;
  private holdsTall = false;

  constructor(private readonly place: Ef9340Placement) {
    this.line = new Uint8Array(place.width);
    this.reset(0);
  }

  /** Lines in the page, and the cell's time before a line's first dot. */
  private get pageLines(): number { return this.r & R_50HZ ? 250 : 210; }
  private get fetchAt(): number { return this.place.left - CELL; }

  /** Power-on, with the beam at the top left at half-dot `now`. */
  reset(now: number): void {
    this.attributes.fill(0);
    this.codes.fill(0);
    this.own.fill(0);
    this.ta = this.tb = 0;
    this.request = Request.None;
    this.doneAt = Infinity;
    this.x = this.y = this.m = this.y0 = this.r = 0;
    this.line.fill(0);
    this.nextLine = 0;
    this.nextLineAt = now + this.fetchAt;
    this.blinkFrames = 0;
    this.blinkedOff = this.lowerHalves = this.holdsTall = false;
  }

  get busy(): boolean { return this.request !== Request.None; }

  // ── Time ─────────────────────────────────────────────────────────────────

  /** Bring the chip up to half-dot `now`. */
  runTo(now: number): void {
    while (this.nextLineAt <= now || this.doneAt <= now) {
      if (this.doneAt <= this.nextLineAt) this.transfer();
      else this.showLine();
    }
  }

  private showLine(): void {
    this.drawLine(this.nextLine - this.place.top);
    this.nextLineAt += this.place.halfDotsPerLine;
    if (++this.nextLine < this.place.linesPerFrame) return;
    this.nextLine = 0;
    // 0.5 Hz: a second on and a second off.
    if (++this.blinkFrames < (this.r & R_50HZ ? 50 : 60)) return;
    this.blinkFrames = 0;
    this.blinkedOff = !this.blinkedOff;
  }

  /** The half-dot a request made at `now` is carried out by. */
  private doneBy(now: number): number {
    const fetchedAt = this.nextLineAt - this.place.halfDotsPerLine;
    const line = (this.nextLine === 0 ? this.place.linesPerFrame : this.nextLine) - 1 - this.place.top;
    const free = fetchedAt + COLUMNS * CELL;
    const showing = (this.r & R_ON) !== 0 && line >= 0 && line < this.pageLines && now < free;
    return (showing ? free : now) + TRANSFER_TIME;
  }

  // ── The mailbox ──────────────────────────────────────────────────────────

  private ask(request: Request, now: number): void {
    if (!this.busy) this.doneAt = this.doneBy(now);
    this.request = request;
  }

  /** The CPU writes TA or (`tb`) TB, for a command or for data. */
  write(command: boolean, tb: boolean, val: number, now: number): void {
    this.runTo(now);
    if (!tb) {
      this.ta = val;
      return;
    }
    this.tb = val;
    this.ask(command ? Request.Command : Request.Data, now);
  }

  read(command: boolean, tb: boolean, now: number): number {
    this.runTo(now);
    if (command) return tb ? 0 : this.busy ? 0x80 : 0;
    if (!tb) return this.ta;
    const val = this.tb;
    this.ask(Request.Data, now);
    return val;
  }

  private transfer(): void {
    const { request } = this;
    this.request = Request.None;
    this.doneAt = Infinity;
    if (request === Request.Command) this.command();
    else this.data();
  }

  private command(): void {
    const { ta } = this;
    switch (this.tb >> 5) {
      case 0: this.x = 0; this.y = ta & 0x1F; break;
      case 1: this.y = ta & 0x1F; break;
      case 2: this.x = ta & 0x3F; break;
      case 3: this.advance(); break;
      case 4: this.m = ta; break;
      case 5: this.r = ta; break;
      case 6: this.y0 = ta & 0x3F; break;
    }
  }

  /** Move the cursor on a cell. Columns past 39 and rows past 23 run on to the end
   *  of their group of eight and then join the ordinary ones. */
  private advance(): void {
    this.x++;
    if (this.x < COLUMNS || (this.x & 7) !== 0) return;
    this.x = 0;
    this.y = (this.y + 1) & 0x1F;
    if (this.y === ROWS) this.y = 0;
  }

  private data(): void {
    const at = pageAddress(this.x, this.y);
    const mode = this.m >> 5;
    switch (mode) {
      case MODE_WRITE: case MODE_WRITE_STAY:
        this.attributes[at] = this.ta;
        this.codes[at] = this.tb;
        break;
      case MODE_READ: case MODE_READ_STAY:
        this.ta = this.attributes[at];
        this.tb = this.codes[at];
        break;
      case MODE_WRITE_SLICE: case MODE_READ_SLICE: {
        const a = this.attributes[at], b = this.codes[at], slice = this.m & 0x0F;
        if (mode === MODE_READ_SLICE) this.ta = this.pattern(a, b, slice);
        else if (isOwn(b)) this.own[ownSliceAddress(a, b, slice)] = this.ta;
        this.m = (this.m & 0xF0) | (slice === SLICES - 1 ? 0 : (slice + 1) & 0x0F);
        return;
      }
      default: return;
    }
    if (mode === MODE_WRITE || mode === MODE_READ) this.advance();
  }

  // ── The picture ──────────────────────────────────────────────────────────

  /** A slice as the character generators hold it. */
  private pattern(a: number, b: number, slice: number): number {
    if (isOwn(b)) return this.own[ownSliceAddress(a, b, slice)];
    if (b >= 0x80 || slice >= SLICES) return 0xFF;
    return this.charset[((a & A_MOSAIC) | b) * SLICES + slice];
  }

  /** Draw line `v` of the page. */
  private drawLine(v: number): void {
    const { r, y0 } = this;
    const { left } = this.place;
    if (v === 0) this.lowerHalves = this.holdsTall = false;
    if ((r & R_ON) === 0 || v < 0 || v >= this.pageLines) {
      this.line.fill(0, left, left + COLUMNS * CELL);
      return;
    }
    if (v < SLICES) {
      if (r & R_SERVICE_ROW) this.drawRow(SERVICE_ROW, v);
      else this.line.fill(r & R_BOXING ? 0 : DOT_SHOWN, left, left + COLUMNS * CELL);
      return;
    }
    const zoom = y0 & Y0_ZOOM ? 2 : 1;
    const down = v - SLICES;
    const slice = Math.floor(down / zoom) % SLICES;
    if (down % (SLICES * zoom) === 0) {
      this.lowerHalves = this.holdsTall && !this.lowerHalves;
      this.holdsTall = false;
    }
    this.drawRow(((y0 & 0x1F) + Math.floor(down / (SLICES * zoom))) % ROWS, slice);
  }

  private drawRow(row: number, slice: number): void {
    const { r, line, lowerHalves } = this;
    const boxing = (r & R_BOXING) !== 0;
    const blinks = (r & R_BLINK) !== 0;
    const off = blinks && this.blinkedOff;
    let back = 0;
    let underline = false, conceal = false, box = false, rightHalf = false;
    let out = this.place.left;

    for (let x = 0; x < COLUMNS; x++, out += CELL) {
      const at = pageAddress(x, row);
      const a = this.attributes[at], b = this.codes[at];
      const cursor = (r & R_CURSOR) !== 0 && x === this.x && row === this.y;
      let dots: number;
      let wide = false;
      const wasBoxed = box;

      if (isDelimiter(a, b)) {
        dots = 0xFF;
        back = (a >> 4) & 7;
        box = (b & DEL_BOX) !== 0;
      } else if (a & A_MOSAIC) {
        dots = this.pattern(a, b, slice);
        back = (a >> 4) & 7;
        if (off && !cursor && (a & A_STABLE) === 0) dots = 0;
      } else {
        let s = slice;
        if (a & A_TALL) {
          this.holdsTall = true;
          // Twenty slices from ten: the first three times, the last once.
          s = Math.max(0, (slice + (lowerHalves ? SLICES : 0) - 1) >> 1);
        }
        dots = underline && s === SLICES - 1 && !isOwn(b) ? 0xFF : this.pattern(a, b, s);
        const reverse = (a & A_REVERSE) !== 0;
        if (blinks && !cursor && (a & A_STABLE) === 0 && off !== reverse) dots = 0;
        if (reverse) dots ^= 0xFF;
        wide = (a & A_WIDE) !== 0;
      }
      if (cursor && !off) dots ^= 0xFF;
      if (wide) dots = DOUBLED[rightHalf ? dots >> 4 : dots & 0x0F];
      rightHalf = wide && !rightHalf;

      const fore = a & 7;
      for (let i = 0; i < CELL; i++) {
        const shown = !boxing || (i < CELL / 2 ? wasBoxed : box);
        const colour = conceal ? 0 : (dots >> i) & 1 ? fore : back;
        line[out + i] = shown ? DOT_SHOWN | colour : 0;
      }
      if (isDelimiter(a, b)) {
        underline = (b & DEL_UNDERLINE) !== 0;
        conceal = (b & DEL_CONCEAL) !== 0 && (r & R_CONCEAL) !== 0;
      }
    }
  }

  /** The rows of the page from the top of the screen down. */
  private shownRows(): number[] {
    if ((this.r & R_ON) === 0) return [];
    const first = this.y0 & 0x1F, count = (this.pageLines / SLICES - 1) / (this.y0 & Y0_ZOOM ? 2 : 1);
    const rows = Array.from({ length: Math.ceil(count) }, (_, i) => (first + i) % ROWS);
    return this.r & R_SERVICE_ROW ? [SERVICE_ROW, ...rows] : rows;
  }

  text(): string {
    return ef9340Text(COLUMNS, this.shownRows(), (x, y) => {
      const at = pageAddress(x, y);
      return [this.attributes[at], this.codes[at]];
    });
  }

  // ── Snapshots ────────────────────────────────────────────────────────────

  saveState(w: StateWriter): void {
    w.raw(this.attributes); w.raw(this.codes); w.raw(this.own);
    for (const v of [this.ta, this.tb, this.request, this.x, this.y, this.m, this.y0, this.r]) w.u8(v);
    w.f64(this.doneAt);
    w.u16(this.nextLine); w.f64(this.nextLineAt);
    w.u8(this.blinkFrames); w.bool(this.blinkedOff);
    w.bool(this.lowerHalves); w.bool(this.holdsTall);
  }

  loadState(s: StateReader): void {
    s.rawInto(this.attributes); s.rawInto(this.codes); s.rawInto(this.own);
    this.ta = s.u8(); this.tb = s.u8(); this.request = s.u8();
    this.x = s.u8(); this.y = s.u8(); this.m = s.u8(); this.y0 = s.u8(); this.r = s.u8();
    this.doneAt = s.f64();
    this.nextLine = s.u16(); this.nextLineAt = s.f64();
    this.blinkFrames = s.u8(); this.blinkedOff = s.bool();
    this.lowerHalves = s.bool(); this.holdsTall = s.bool();
  }
}
