/**
 * Nc100Video — the 480-dot LCD, drawn from RAM: 64 lines on the NC100 and 128 on
 * the NC200.
 *
 * The display has no frame buffer of its own: it scans a block of internal RAM,
 * 4K or 8K, set by the top bits of port 00h (A15-A12, or A15-A13 for the larger
 * block). Each line is 64 bytes, of which the first 60 carry the 480 dots; bit 7
 * is the leftmost pixel and a 1 is a dark dot.
 */

import { ncBoard, type NcBoard } from './board.ts';
import {
  NC100_FLAT_OFF, NC100_FLAT_ON, NC100_LCD_OFF, NC100_LCD_ON, NC100_LCD_STRIDE, NC100_LCD_WIDTH,
  NC200_LCD_OFF, NC200_LCD_ON, NC200_LIT_OFF, NC200_LIT_ON,
} from './constants.ts';

const BYTES_PER_LINE = NC100_LCD_WIDTH / 8;

export class Nc100Video {
  /** ABGR framebuffer. */
  readonly pixels: Uint32Array<ArrayBuffer>;

  /** ABGR of an off and an on pixel. */
  off = NC100_LCD_OFF;
  on = NC100_LCD_ON;

  private flat = false;
  private lit = false;

  constructor(private readonly board: NcBoard = ncBoard('nc100')) {
    this.pixels = new Uint32Array(NC100_LCD_WIDTH * board.lcdLines);
    this.pickColours();
    this.blank();
  }

  /** Use the colours for a flat panel, or the LCD's own. They show from the
   *  next picture drawn. */
  setFlatPanel(flat: boolean): void {
    this.flat = flat;
    this.pickColours();
  }

  /** The light behind the screen. A flat panel has its own, so it shows no change. */
  setBacklight(lit: boolean): void {
    if (lit === this.lit) return;
    this.lit = lit;
    this.pickColours();
  }

  private pickColours(): void {
    if (this.flat) {
      this.off = NC100_FLAT_OFF;
      this.on = NC100_FLAT_ON;
    } else if (this.board.backlight) {
      this.off = this.lit ? NC200_LIT_OFF : NC200_LCD_OFF;
      this.on = this.lit ? NC200_LIT_ON : NC200_LCD_ON;
    } else {
      this.off = NC100_LCD_OFF;
      this.on = NC100_LCD_ON;
    }
  }

  /** RAM address the display starts at, from the value written to port 00h. */
  displayStart(port00: number): number { return (port00 & this.board.displayMask) << 8; }

  /** Bytes of RAM the display takes up. */
  get bytes(): number { return this.board.lcdLines * NC100_LCD_STRIDE; }

  /** Draw the screen held at `start` in `ram`. */
  render(ram: Uint8Array, start: number): void {
    const { pixels: px, off, on } = this;
    const { lcdLines } = this.board;
    let out = 0;
    for (let y = 0; y < lcdLines; y++) {
      let at = start + y * NC100_LCD_STRIDE;
      for (let x = 0; x < BYTES_PER_LINE; x++) {
        const b = ram[at++];
        px[out++] = b & 0x80 ? on : off;
        px[out++] = b & 0x40 ? on : off;
        px[out++] = b & 0x20 ? on : off;
        px[out++] = b & 0x10 ? on : off;
        px[out++] = b & 0x08 ? on : off;
        px[out++] = b & 0x04 ? on : off;
        px[out++] = b & 0x02 ? on : off;
        px[out++] = b & 0x01 ? on : off;
      }
    }
  }

  /** A blank (powered-off) screen. */
  blank(): void { this.pixels.fill(this.off); }
}
