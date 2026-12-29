/** Where a screen mode's character grid sits in an Acorn's frame buffer. */
export interface AcornTextLayout {
  readonly cols: number;
  readonly rows: number;
  /** Top left of the grid, in buffer pixels. */
  readonly x: number;
  readonly y: number;
  /** A cell's pitch; the width can be fractional. */
  readonly cellW: number;
  readonly cellH: number;
  /** The lines of the cell a character is drawn on (less than `cellH` in the
   *  gapped modes 3 and 6). */
  readonly glyphH: number;
}
