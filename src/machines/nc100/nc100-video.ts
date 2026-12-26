/**
 * Nc100Video — the 480x64 LCD, drawn from RAM.
 *
 * The display has no frame buffer of its own: it scans a 4K block of internal
 * RAM, set by the high nibble of port 00h (that nibble is A15-A12). Each of the
 * 64 lines is 64 bytes, of which the first 60 carry the 480 dots; bit 7 is the
 * leftmost pixel and a 1 is a dark dot.
 */

import {
  NC100_LCD_BYTES, NC100_LCD_HEIGHT, NC100_LCD_OFF, NC100_LCD_ON, NC100_LCD_STRIDE,
  NC100_LCD_WIDTH,
} from './constants.ts';

const BYTES_PER_LINE = NC100_LCD_WIDTH / 8;

export class Nc100Video {
  /** ABGR framebuffer. */
  readonly pixels = new Uint32Array(NC100_LCD_WIDTH * NC100_LCD_HEIGHT).fill(NC100_LCD_OFF);

  /** RAM address the display starts at, from the value written to port 00h. */
  static displayStart(port00: number): number { return (port00 & 0xf0) << 8; }

  /** Draw the screen held at `start` in `ram`. */
  render(ram: Uint8Array, start: number): void {
    const px = this.pixels;
    let out = 0;
    for (let y = 0; y < NC100_LCD_HEIGHT; y++) {
      let at = start + y * NC100_LCD_STRIDE;
      for (let x = 0; x < BYTES_PER_LINE; x++) {
        const b = ram[at++];
        px[out++] = b & 0x80 ? NC100_LCD_ON : NC100_LCD_OFF;
        px[out++] = b & 0x40 ? NC100_LCD_ON : NC100_LCD_OFF;
        px[out++] = b & 0x20 ? NC100_LCD_ON : NC100_LCD_OFF;
        px[out++] = b & 0x10 ? NC100_LCD_ON : NC100_LCD_OFF;
        px[out++] = b & 0x08 ? NC100_LCD_ON : NC100_LCD_OFF;
        px[out++] = b & 0x04 ? NC100_LCD_ON : NC100_LCD_OFF;
        px[out++] = b & 0x02 ? NC100_LCD_ON : NC100_LCD_OFF;
        px[out++] = b & 0x01 ? NC100_LCD_ON : NC100_LCD_OFF;
      }
    }
  }

  /** A blank (powered-off) screen. */
  blank(): void { this.pixels.fill(NC100_LCD_OFF); }
}

export { NC100_LCD_BYTES };
