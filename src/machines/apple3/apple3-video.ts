/**
 * Apple III video.
 *
 * Eight modes, picked by four switches (VM0-VM3); VM2 picks the page:
 *
 *   VM3 VM1 VM0
 *    0   0   0   40 columns, black and white
 *    0   0   1   40 columns, a foreground and background colour to each cell
 *    0   1   x   80 columns, black and white
 *    1   0   0   280x192, black and white
 *    1   0   1   280x192, a foreground and background colour to each 7 dots
 *    1   1   0   560x192, black and white
 *    1   1   1   140x192 in any of 16 colours
 *
 * Text is in the system bank, graphics in user bank 0. Every mode but the two
 * plain ones reads two bytes for each of the 40 columns, one from each of a
 * pair of pages 1K (text) or 8K (graphics) apart, and every page has the Apple
 * II's interleave.
 *
 * The character set is in a RAM of its own that the CPU cannot reach. While
 * character download is on, the scanner copies 64 bytes into it at each
 * vertical blanking from the "screen holes" of the text pages: the font bytes
 * from the first, and which character each belongs to from the second.
 */

import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import {
  APPLE3_ACTIVE_WIDTH, APPLE3_BORDER_LEFT, APPLE3_BORDER_TOP, APPLE3_SCREEN_HEIGHT, APPLE3_SCREEN_WIDTH, APPLE3_VBL_LINE,
} from './constants.ts';

const rgb = (r: number, g: number, b: number): number => ((0xFF << 24) | (b * 17 << 16) | (g * 17 << 8) | r * 17) >>> 0;

/** The colours, in the order software numbers them. */
export const APPLE3_COLORS: readonly number[] = [
  rgb(0, 0, 0), rgb(13, 0, 3), rgb(0, 0, 9), rgb(13, 2, 13),
  rgb(0, 7, 2), rgb(5, 5, 5), rgb(2, 2, 15), rgb(6, 10, 15),
  rgb(8, 5, 0), rgb(15, 6, 0), rgb(10, 10, 10), rgb(15, 9, 8),
  rgb(1, 13, 0), rgb(15, 15, 0), rgb(4, 15, 9), rgb(15, 15, 15),
];
/** The black and white output shows each colour as its own shade of grey. */
export const APPLE3_GREYS: readonly number[] = Array.from({ length: 16 }, (_, i) => rgb(i, i, i));

export type Apple3Output = 'color' | 'grey';

/** Fields between flips of the flashing characters. */
const FLASH_FRAMES = 15;

const VM0 = 1, VM1 = 2, VM2 = 4, VM3 = 8;

/** Offset in a text page of a character row. */
export function textRowOffset(row: number): number { return ((row & 7) << 7) + (row >> 3) * 40; }
/** Offset in a graphics page of a line. */
export function graphicsLineOffset(y: number): number { return ((y & 7) << 10) + textRowOffset(y >> 3); }

export class Apple3Video {
  readonly pixels = new Uint8Array(APPLE3_SCREEN_WIDTH * APPLE3_SCREEN_HEIGHT * 4);
  private readonly px = new Uint32Array(this.pixels.buffer);

  /** The mode switches: bit n is VMn. */
  mode = 0;
  /** $C0D9: the lines of each group of eight are shown from `scroll` on. */
  smoothScroll = false;
  scroll = 0;
  /** $C0DB: the character set is being loaded. */
  download = false;
  /** 128 characters of eight rows. Bit 0 is the left dot; bit 7 makes the row
   *  flash when the character is inverse. */
  readonly font = new Uint8Array(1024);
  output: Apple3Output = 'color';
  private flashCount = 0;
  private flash = false;

  get palette(): readonly number[] { return this.output === 'color' ? APPLE3_COLORS : APPLE3_GREYS; }
  get graphics(): boolean { return (this.mode & VM3) !== 0; }
  get columns(): 40 | 80 { return this.mode & VM1 ? 80 : 40; }
  get colorText(): boolean { return (this.mode & (VM1 | VM0)) === VM0; }
  get page2(): boolean { return (this.mode & VM2) !== 0; }

  setSwitch(n: number, on: boolean): void {
    this.mode = on ? this.mode | (1 << n) : this.mode & ~(1 << n);
  }

  /** The start of vertical blanking. `text` is the system bank. */
  verticalBlank(ram: Uint8Array, system: number): void {
    if (++this.flashCount >= FLASH_FRAMES) { this.flashCount = 0; this.flash = !this.flash; }
    if (!this.download) return;
    for (let hole = 0; hole < 8; hole++) {
      const at = system + 0x478 + hole * 0x80;
      for (let i = 0; i < 8; i++) {
        const row = ((hole & 3) << 1) | (i >> 2);
        this.font[((ram[at + 0x400 + i] & 0x7F) << 3) | row] = ram[at + i];
      }
    }
  }

  /** Draw line `y` (0-191). */
  drawLine(y: number, ram: Uint8Array, system: number, on: boolean): void {
    if (y >= APPLE3_VBL_LINE) return;
    const at = (y + APPLE3_BORDER_TOP) * APPLE3_SCREEN_WIDTH + APPLE3_BORDER_LEFT;
    if (!on) this.px.fill(0xFF000000, at, at + APPLE3_ACTIVE_WIDTH);
    else if (this.graphics) this.drawGraphics(y, at, ram);
    else this.drawText(y, at, ram, system);
  }

  /** One character's row of dots, with inverse and flash worked out. */
  private glyph(ch: number, line: number): number {
    const dots = this.font[((ch & 0x7F) << 3) | line];
    const inverse = (ch & 0x80) === 0 && !((dots & 0x80) !== 0 && this.flash);
    return inverse ? ~dots & 0x7F : dots & 0x7F;
  }

  private drawText(y: number, at: number, ram: Uint8Array, system: number): void {
    const { px } = this;
    const colors = this.palette;
    const line = y & 7;
    const row = textRowOffset(y >> 3);
    if (this.columns === 80) {
      const white = colors[15], black = colors[0];
      for (let col = 0; col < 80; col++) {
        let dots = this.glyph(ram[system + (col & 1 ? 0x800 : 0x400) + row + (col >> 1)], line);
        for (let i = 0; i < 7; i++, dots >>= 1) px[at++] = dots & 1 ? white : black;
      }
      return;
    }
    const chars = system + (this.page2 ? 0x800 : 0x400) + row;
    const attrs = system + (this.page2 ? 0x400 : 0x800) + row;
    const inColor = this.colorText;
    for (let col = 0; col < 40; col++) {
      const attr = inColor ? ram[attrs + col] : 0xF0;
      this.wideDots(at, this.glyph(ram[chars + col], line), colors[attr >> 4], colors[attr & 0x0F]);
      at += 14;
    }
  }

  /** Seven dots, each two of the buffer's pixels wide. */
  private wideDots(at: number, dots: number, ink: number, paper: number): void {
    const { px } = this;
    for (let i = 0; i < 7; i++, dots >>= 1) {
      const c = dots & 1 ? ink : paper;
      px[at++] = c;
      px[at++] = c;
    }
  }

  private drawGraphics(y: number, at: number, ram: Uint8Array): void {
    const { px } = this;
    const colors = this.palette;
    const line = graphicsLineOffset(this.smoothScroll ? (y & ~7) | ((y + this.scroll) & 7) : y);
    const white = colors[15], black = colors[0];
    const kind = this.mode & (VM1 | VM0);
    if (kind === 0) {
      const first = (this.page2 ? 0x2000 : 0) + line;
      for (let col = 0; col < 40; col++, at += 14) this.wideDots(at, ram[first + col], white, black);
      return;
    }
    const a = (this.page2 ? 0x4000 : 0) + line;
    const b = a + 0x2000;
    if (kind === VM0) {
      for (let col = 0; col < 40; col++, at += 14) {
        const attr = ram[b + col];
        this.wideDots(at, ram[a + col], colors[attr >> 4], colors[attr & 0x0F]);
      }
      return;
    }
    if (kind === VM1) {
      for (let col = 0; col < 40; col++) {
        let dots = (ram[a + col] & 0x7F) | (ram[b + col] & 0x7F) << 7;
        for (let i = 0; i < 14; i++, dots >>= 1) px[at++] = dots & 1 ? white : black;
      }
      return;
    }
    // Four bytes hold 28 bits: seven dots of four, the first in the lowest.
    for (let col = 0; col < 40; col += 2) {
      let bits = (ram[a + col] & 0x7F) | (ram[b + col] & 0x7F) << 7
        | (ram[a + col + 1] & 0x7F) << 14 | (ram[b + col + 1] & 0x7F) << 21;
      for (let dot = 0; dot < 7; dot++, bits >>= 4) {
        const c = colors[bits & 0x0F];
        px[at++] = c; px[at++] = c; px[at++] = c; px[at++] = c;
      }
    }
  }

  /** Draw the whole picture with the switches as they are. */
  drawFrame(ram: Uint8Array, system: number, on: boolean): void {
    for (let y = 0; y < APPLE3_VBL_LINE; y++) this.drawLine(y, ram, system, on);
  }

  reset(): void {
    this.mode = 0;
    this.smoothScroll = this.download = this.flash = false;
    this.scroll = this.flashCount = 0;
    this.px.fill(0xFF000000);
  }

  saveState(w: StateWriter): void {
    w.u8(this.mode); w.bool(this.smoothScroll); w.u8(this.scroll); w.bool(this.download);
    w.raw(this.font); w.u8(this.flashCount); w.bool(this.flash);
  }

  loadState(r: StateReader): void {
    this.mode = r.u8() & 0x0F; this.smoothScroll = r.bool(); this.scroll = r.u8() & 7; this.download = r.bool();
    r.rawInto(this.font); this.flashCount = r.u8(); this.flash = r.bool();
  }
}
