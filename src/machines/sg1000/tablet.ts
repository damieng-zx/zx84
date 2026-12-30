/**
 * The drawing tablet built into the Terebi Oekaki cartridge, which has the
 * program's 8K of ROM and these registers, each repeated through its 8K:
 *
 *   6000 write   bit 0 picks what is measured: 1 across, 0 down
 *   A000 write   starts a measurement
 *   8000 read    bit 7: still measuring; bit 0: 0 while the pen presses
 *   A000 read    the position
 *
 * The program shows the pen 3 to the right of the position it reads and 28 (0x1C)
 * above it, so those are the tablet's margins here. How long a measurement takes is
 * not known; this one is always ready.
 *
 * What a read gives is kept as whole pages, so the memory map can point at them and
 * reading them costs nothing extra.
 */

const PAGE = 0x400;
const LEFT_MARGIN = 3;
const TOP_MARGIN = 0x1C;
const MAX_X = 255;
const MAX_Y = 191;

export class DrawingTablet {
  readonly statusPage = new Uint8Array(PAGE);
  readonly positionPage = new Uint8Array(PAGE);
  private across = false;
  private penX = 128;
  private penY = 96;
  private pressed = false;

  constructor() { this.update(); }

  /** Where the pen is over the picture, in pixels. */
  get x(): number { return this.penX; }
  get y(): number { return this.penY; }
  get down(): boolean { return this.pressed; }
  get measuresAcross(): boolean { return this.across; }

  selectAxis(value: number): void {
    this.across = (value & 1) !== 0;
    this.update();
  }

  moveTo(x: number, y: number): void {
    this.penX = Math.max(0, Math.min(MAX_X, x));
    this.penY = Math.max(0, Math.min(MAX_Y, y));
    this.update();
  }

  press(down: boolean): void {
    this.pressed = down;
    this.update();
  }

  private update(): void {
    this.statusPage.fill(this.pressed ? 0x7E : 0x7F);
    this.positionPage.fill(this.across
      ? Math.max(0, Math.round(this.penX) - LEFT_MARGIN)
      : Math.round(this.penY) + TOP_MARGIN);
  }
}
