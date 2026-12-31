/**
 * What pressing the on-screen caps does, free of any framework so that it can
 * be tested on a real machine.
 *
 * SHIFT, CNT and the MO5's BASIC are held with another key, which one pointer
 * cannot do. So a press latches them for the next key, and a second press lets
 * them go. ACC is pressed before its key on the machine too, so it needs nothing.
 */

import { type Cell, keyCell } from '../../keyboard.ts';

/** The cells the caps close, as `createMatrixKeyboard` gives them. */
export interface Cells {
  isDown(row: number, col: number): boolean;
  press(row: number, col: number): void;
  release(row: number, col: number): void;
}

const LATCHING = ['SHIFT', 'CTRL', 'BASIC'].map((name) => String(keyCell(name)));

export class ThomsonOnScreenKeys {
  private readonly latched = new Map<string, Cell>();
  /** The other caps under a pointer. */
  private readonly down = new Set<string>();

  constructor(private readonly cells: Cells) {}

  isDown(cell: Cell): boolean { return this.cells.isDown(cell[0], cell[1]); }

  press(cell: Cell): void {
    const id = String(cell);
    if (!LATCHING.includes(id)) {
      this.down.add(id);
      this.cells.press(cell[0], cell[1]);
    } else if (this.latched.delete(id)) {
      this.cells.release(cell[0], cell[1]);
    } else {
      this.latched.set(id, cell);
      this.cells.press(cell[0], cell[1]);
    }
  }

  release(cell: Cell): void {
    if (!this.down.delete(String(cell))) return;
    this.cells.release(cell[0], cell[1]);
    if (this.down.size > 0) return;
    for (const [row, col] of this.latched.values()) this.cells.release(row, col);
    this.latched.clear();
  }
}
