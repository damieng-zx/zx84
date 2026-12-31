/**
 * The Thomson gate array: the picture, its timing signals and the light pen's
 * position latch.
 *
 * A cell is 8 pixels wide and one line high, made from a pixel byte and a
 * colour byte at the same address in two 8K planes. The chip shows one cell per
 * CPU cycle, so the picture is drawn cell by cell, up to the beam, before
 * anything it is made from changes (`catchUp`). Within a cycle the video fetch
 * comes first: a write in cycle n shows from cell n + 1.
 *
 * Time is in CPU cycles from the start of the frame, which is frame sync. Cycle 0 of a line fetches the first picture cell; the left border
 * comes at the end of the line before.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';
import {
  ACTIVE_CELLS, ACTIVE_LINES, BORDER_LEFT, BORDER_LEFT_CELLS, BORDER_RIGHT_CELLS, BORDER_TOP, CELL_PIXELS,
  CYCLES_PER_FRAME, CYCLES_PER_LINE, FIRST_ACTIVE_LINE, SCREEN_HEIGHT, SCREEN_WIDTH,
} from './constants.ts';

/**
 * The 16 colours as the MO5 manual tabulates them: red, green and blue levels
 * from 0 to 15. Bit 0 of the number is red, bit 1 green, bit 2 blue and bit 3
 * pastel; "pastel white" is orange.
 */
const LEVELS: readonly (readonly [number, number, number])[] = [
  [0, 0, 0], [15, 5, 5], [0, 15, 0], [15, 15, 0], [5, 5, 15], [15, 0, 15], [5, 15, 15], [15, 15, 15],
  [10, 10, 10], [15, 10, 10], [10, 15, 10], [15, 15, 10], [5, 10, 15], [15, 10, 15], [10, 15, 15], [15, 10, 5],
];

export const COLOUR_NAMES = [
  'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'grey', 'pink', 'light green', 'light yellow', 'light blue', 'light magenta', 'light cyan', 'orange',
] as const;

/** As ABGR words, the frame buffer's order. */
export const THOMSON_PALETTE = Uint32Array.from(
  LEVELS, ([r, g, b]) => (0xFF000000 | (b * 17 << 16) | (g * 17 << 8) | (r * 17)) >>> 0);

/** The ink and paper, as ABGR words, for each value of a colour byte. */
export interface ColourByte { readonly ink: Uint32Array; readonly paper: Uint32Array }

function colourByte(ink: (c: number) => number, paper: (c: number) => number): ColourByte {
  return {
    ink: Uint32Array.from({ length: 256 }, (_, c) => THOMSON_PALETTE[ink(c)]),
    paper: Uint32Array.from({ length: 256 }, (_, c) => THOMSON_PALETTE[paper(c)]),
  };
}

/** The MO5: ink number in the high half, paper in the low. */
export const MO5_COLOUR_BYTE = colourByte((c) => c >> 4, (c) => c & 15);

/** The TO7/70: bits 0-2 the paper, bits 3-5 the ink, then a tint bit for each (6
 *  ink, 7 paper) that is 0 for pastel, so that the bytes of the older TO7, which
 *  set both, keep their colours. */
export const TO770_COLOUR_BYTE = colourByte(
  (c) => ((c >> 3) & 7) | (c & 0x40 ? 0 : 8), (c) => (c & 7) | (c & 0x80 ? 0 : 8));

/** Cells with any border in them, each side: the outer one is half blanked. */
const LEFT_CELLS = Math.ceil(BORDER_LEFT_CELLS);
const LINE_CELLS = LEFT_CELLS + ACTIVE_CELLS + Math.ceil(BORDER_RIGHT_CELLS);
/** Blanked pixels of the first cell. */
const BLANKED = LEFT_CELLS * CELL_PIXELS - BORDER_LEFT;
const FIRST_SHOWN_LINE = FIRST_ACTIVE_LINE - BORDER_TOP;
const END_SHOWN_LINE = FIRST_SHOWN_LINE + SCREEN_HEIGHT;
const RIGHT_BORDER_CELL = LEFT_CELLS + ACTIVE_CELLS;

/** Register 2 in cycle `cycle` of a line. */
const lineStatus = (cycle: number): number => ((cycle & 8) << 4) | (cycle < ACTIVE_CELLS ? 0x40 : 0);

export class ThomsonGateArray {
  readonly pixels32 = new Uint32Array(SCREEN_WIDTH * SCREEN_HEIGHT).fill(THOMSON_PALETTE[0]);
  readonly pixels = new Uint8Array(this.pixels32.buffer);

  /** The border colour's number, 0 to 15. Call `catchUp` before changing it. */
  border = 0;

  /** The position counter as the light pen last latched it. */
  private latch = 0;
  /** Register 2 as it was then. */
  private latchedStatus = 0;
  /** Bit 0 of register 0 as written: register 2 reads as the pen latched it. */
  private penMode = false;

  /** How far the picture is drawn: the beam's position, counted from the left
   *  border of line 0 so that a shown line is one run of cells. */
  private drawn = 0;

  /** `colours` and `shapes` are the two 8K planes. */
  constructor(
    private readonly colours: Uint8Array, private readonly shapes: Uint8Array,
    private readonly colourByte: ColourByte,
  ) {}

  reset(): void {
    this.latch = 0;
    this.latchedStatus = 0;
    this.penMode = false;
    this.border = 0;
  }

  startFrame(): void { this.drawn = 0; }

  /** Draw every cell whose fetch comes at or before cycle `t` of the frame. */
  catchUp(t: number): void {
    this.drawTo(Math.min(t, CYCLES_PER_FRAME - 1) + LEFT_CELLS + 1);
  }

  /** Paint out the cells of the 40 by 25 text screen that the text overlay
   *  draws, in the colour behind the letter: the ink where `inverse` is 1. */
  blankCells(mask: readonly boolean[], inverse: readonly number[]): void {
    const { colours, colourByte } = this;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const col = i % ACTIVE_CELLS;
      const behind = inverse[i] ? colourByte.ink : colourByte.paper;
      const top = Math.floor(i / ACTIVE_CELLS) * 8;
      for (let y = top; y < top + 8; y++) {
        const at = (BORDER_TOP + y) * SCREEN_WIDTH + BORDER_LEFT + col * CELL_PIXELS;
        this.pixels32.fill(behind[colours[y * ACTIVE_CELLS + col]], at, at + CELL_PIXELS);
      }
    }
  }

  private drawTo(target: number): void {
    const { pixels32, shapes, colours, colourByte } = this;
    let at = this.drawn;
    while (at < target) {
      const line = Math.floor(at / CYCLES_PER_LINE);
      if (line < FIRST_SHOWN_LINE) { at = Math.min(target, FIRST_SHOWN_LINE * CYCLES_PER_LINE); continue; }
      if (line >= END_SHOWN_LINE) { at = target; break; }
      const lineStart = line * CYCLES_PER_LINE;
      let cell = at - lineStart;
      const end = Math.min(LINE_CELLS, target - lineStart);
      const rowStart = (line - FIRST_SHOWN_LINE) * SCREEN_WIDTH;
      const row = line - FIRST_ACTIVE_LINE;
      const active = row >= 0 && row < ACTIVE_LINES;
      const border = THOMSON_PALETTE[this.border];
      for (; cell < end; cell++) {
        const x = cell * CELL_PIXELS - BLANKED;
        if (!active || cell < LEFT_CELLS || cell >= RIGHT_BORDER_CELL) {
          pixels32.fill(border, rowStart + Math.max(0, x), rowStart + Math.min(SCREEN_WIDTH, x + CELL_PIXELS));
          continue;
        }
        let px = rowStart + x;
        const addr = row * ACTIVE_CELLS + cell - LEFT_CELLS;
        const colour = colours[addr];
        const ink = colourByte.ink[colour];
        const paper = colourByte.paper[colour];
        const shape = shapes[addr];
        for (let bit = 0x80; bit !== 0; bit >>= 1) pixels32[px++] = shape & bit ? ink : paper;
      }
      at = target >= lineStart + CYCLES_PER_LINE ? lineStart + CYCLES_PER_LINE : target;
    }
    if (at > this.drawn) this.drawn = at;
  }

  /**
   * The light pen sees the beam at pixel `x` of picture line `row`. Left of the
   * picture `x` is negative, and right of it 320 or more.
   *
   * The counter has one count for a pixel and goes on through both borders and
   * below the picture, so 320 more is the same place on the next line. Both ROMs
   * rely on that at the edges. They also take 64 off in four border cells, 46, 47,
   * 62 and 63 of the line, so the counter must run that much ahead there.
   */
  latchPen(x: number, row: number): void {
    const cycle = Math.floor(x / CELL_PIXELS) & (CYCLES_PER_LINE - 1);
    const ahead = cycle >= ACTIVE_CELLS && (cycle & 14) === 14 ? 64 : 0;
    this.latch = (row * ACTIVE_CELLS * CELL_PIXELS + x + ahead) & 0xFFFF;
    this.latchedStatus = lineStatus(cycle);
  }

  /** Write register `reg`. Only register 0 is known to take anything. */
  write(reg: number, value: number): void {
    if (reg === 0) this.penMode = (value & 1) !== 0;
  }

  /**
   * Read register `reg` (0 to 3) in cycle `t` of the frame.
   *
   * 0-1  position counter, high byte first. MAME lets the CPU read it at any
   *      time; a test on a real machine found that only the light pen latches
   *      it, so without a pen it does not move.
   * 2    bit 7: bit 3 of the cycle counter within the line; bit 6: the beam is
   *      in the 40 cells of the picture. Both as the pen latched them while bit 0
   *      of register 0 is set
   * 3    bit 7: the beam is in the 200 lines of the picture
   */
  read(reg: number, t: number): number {
    const at = t % CYCLES_PER_FRAME;
    const cycle = at % CYCLES_PER_LINE;
    switch (reg & 3) {
      case 0: return this.latch >> 8;
      case 1: return this.latch & 0xFF;
      case 2: return this.penMode ? this.latchedStatus : lineStatus(cycle);
      default: {
        const row = Math.floor(at / CYCLES_PER_LINE) - FIRST_ACTIVE_LINE;
        return row >= 0 && row < ACTIVE_LINES ? 0x80 : 0;
      }
    }
  }

  saveState(w: StateSink): void {
    w.u8(this.border);
    w.u16(this.latch);
    w.u8(this.latchedStatus);
    w.bool(this.penMode);
  }

  loadState(r: StateSource): void {
    this.border = r.u8() & 15;
    this.latch = r.u16();
    this.latchedStatus = r.u8();
    this.penMode = r.bool();
  }
}
