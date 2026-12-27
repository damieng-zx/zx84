/**
 * Nc100Video — the 480x64 LCD, drawn from RAM.
 *
 * The display has no frame buffer of its own: it scans a 4K block of internal
 * RAM, set by the high nibble of port 00h (that nibble is A15-A12). Each of the
 * 64 lines is 64 bytes, of which the first 60 carry the 480 dots; bit 7 is the
 * leftmost pixel and a 1 is a dark dot.
 */

import {
  NC100_FLAT_OFF, NC100_FLAT_ON, NC100_LCD_BYTES, NC100_LCD_HEIGHT, NC100_LCD_OFF,
  NC100_LCD_ON, NC100_LCD_STRIDE, NC100_LCD_WIDTH,
} from './constants.ts';

const BYTES_PER_LINE = NC100_LCD_WIDTH / 8;

export class Nc100Video {
  /** ABGR framebuffer. */
  readonly pixels = new Uint32Array(NC100_LCD_WIDTH * NC100_LCD_HEIGHT).fill(NC100_LCD_OFF);

  /** ABGR of an off and an on pixel. */
  off = NC100_LCD_OFF;
  on = NC100_LCD_ON;

  /** Use the colours for a flat panel, or the LCD's own. They show from the
   *  next picture drawn. */
  setFlatPanel(flat: boolean): void {
    this.off = flat ? NC100_FLAT_OFF : NC100_LCD_OFF;
    this.on = flat ? NC100_FLAT_ON : NC100_LCD_ON;
  }

  /** RAM address the display starts at, from the value written to port 00h. */
  static displayStart(port00: number): number { return (port00 & 0xf0) << 8; }

  /** Draw the screen held at `start` in `ram`. */
  render(ram: Uint8Array, start: number): void {
    const { pixels: px, off, on } = this;
    let out = 0;
    for (let y = 0; y < NC100_LCD_HEIGHT; y++) {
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

export { NC100_LCD_BYTES };
