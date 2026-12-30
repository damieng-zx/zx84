/**
 * Lays a V9938's scanlines out in a machine's frame buffer: the picture, and as
 * much of the border as the buffer has room for, each line in the state the
 * chip is in when it is drawn.
 *
 * A machine's frame starts with the first line of the picture, so the lines
 * above it are the last ones of the frame before. They are kept aside and put
 * in place when the next frame starts, which keeps every line of a picture from
 * the same field.
 */

import { V9938_WIDTH, type V9938 } from './v9938.ts';

export class V9938Raster {
  private readonly width: number;
  /** The rows above the picture, for the next frame. */
  private readonly above: Uint32Array;
  private hasAbove = false;

  /** @param border pixels each side of the picture
   *  @param height rows in the buffer
   *  @param tallest the most lines a picture has; a shorter one is centred */
  constructor(
    private readonly vdp: V9938,
    private readonly border: number,
    private readonly height: number,
    private readonly tallest: number,
  ) {
    this.width = V9938_WIDTH + border * 2;
    this.above = new Uint32Array(this.width * height);
  }

  /** The buffer row a picture of `lines` lines starts on. */
  top(lines: number): number { return (this.height - this.tallest) / 2 + ((this.tallest - lines) >> 1); }

  /** Forget the rows kept from the last frame. */
  reset(): void { this.hasAbove = false; }

  /** Start a frame whose picture has `lines` lines. */
  beginFrame(px: Uint32Array, lines: number): void {
    const size = this.top(lines) * this.width;
    if (this.hasAbove) px.set(this.above.subarray(0, size));
    else px.fill(this.vdp.backdrop(), 0, size);
  }

  /** Draw frame line `line` of `linesPerFrame`, if it falls in the buffer. */
  drawLine(px: Uint32Array, line: number, lines: number, linesPerFrame: number): void {
    const top = this.top(lines);
    if (top + line < this.height) {
      this.vdp.renderScanline(px, (top + line) * this.width, line, this.border);
      return;
    }
    const before = linesPerFrame - line;
    if (before > top) return;
    this.vdp.renderScanline(this.above, (top - before) * this.width, -before, this.border);
    this.hasAbove = true;
  }
}
