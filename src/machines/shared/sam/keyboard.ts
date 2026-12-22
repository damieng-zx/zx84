/** Seven active-low PIA rows, eight columns. The Dragon and CoCo use
 * different row orders but the same Shift and Enter switches. */
import type { HostKeyEvent } from '@/machines/machine.ts';

export type Cell = readonly [number, number];
export interface CharKey { readonly cell: Cell; readonly shift: boolean }

export const SHIFT: Cell = [6, 7];
export const ENTER: Cell = [6, 0];

export class SamKeyboard {
  constructor(
    private readonly physical: Record<string, Cell>,
    readonly characters: Record<string, CharKey>,
  ) {}

  /** Pressed rows per column: bit r of `cols[c]` is row r. */
  private readonly cols = new Uint8Array(8);
  /** The host's own Shift key. */
  private hostShift = false;
  /** A held character key's SHIFT requirement, overriding the host's. */
  private forcedShift: boolean | null = null;
  /** The cell the forced shift belongs to. */
  private forcedCell: Cell | null = null;
  /** A host key may change its printed character if Shift is released first. */
  private readonly held = new Map<string, CharKey>();
  /** Keys this board adds to the matrix (the CoCo 3's). */
  private readonly extra: Record<string, Cell> = {};

  /** Wire more host keys into the matrix. */
  addKeys(keys: Record<string, Cell>): void { Object.assign(this.extra, keys); }

  setCell(row: number, col: number, down: boolean): void {
    if (row < 0 || row > 6 || col < 0 || col > 7) return;
    if (down) this.cols[col] |= 1 << row;
    else this.cols[col] &= ~(1 << row);
  }

  /** The cells as the ROM sees them, a byte per column (bit r is row r),
   *  for the on-screen keyboard's mirror: SHIFT as `colRows` resolves it. */
  get pressedColumns(): ArrayLike<number> {
    for (let c = 0; c < 8; c++) this.merged[c] = this.colRows(c);
    return this.merged;
  }
  private readonly merged = new Uint8Array(8);

  isPressed(row: number, col: number): boolean {
    return (this.cols[col] & (1 << row)) !== 0;
  }

  private get shiftDown(): boolean {
    return this.forcedShift ?? this.hostShift;
  }

  /** The rows (PA0-PA6, active low) seen while the columns sit at `pb`
   *  (pin levels; a low bit is a strobed column). PA7 is not the keyboard's
   *  and reads high here. */
  rowsFor(pb: number): number {
    let low = 0;
    for (let c = 0; c < 8; c++) {
      if ((pb & (1 << c)) === 0) low |= this.colRows(c);
    }
    return ~low & 0xFF;
  }

  /** The columns (PB0-PB7, active low) seen while the rows sit at `pa`. */
  columnsFor(pa: number): number {
    let low = 0;
    for (let c = 0; c < 8; c++) {
      if ((this.colRows(c) & ~pa & 0x7F) !== 0) low |= 1 << c;
    }
    return ~low & 0xFF;
  }

  /** A column's pressed rows. SHIFT is down when a held host character key
   *  needs it, up when that key needs it up, and otherwise down while the
   *  host's Shift or the SHIFT cell itself (the on-screen cap) is held. */
  private colRows(c: number): number {
    let rows = this.cols[c];
    if (c !== SHIFT[1]) return rows;
    const bit = 1 << SHIFT[0];
    if (this.forcedShift === true) rows |= bit;
    else if (this.forcedShift === false) rows &= ~bit;
    else if (this.hostShift) rows |= bit;
    return rows;
  }

  /** Press the key that types `ch`, with the SHIFT state it needs. The
   *  caller releases it (`releaseAll`). */
  pressChar(ch: string): boolean {
    const mapped = this.characters[ch] ?? this.characters[ch.toUpperCase()];
    if (!mapped) return false;
    this.setCell(mapped.cell[0], mapped.cell[1], true);
    this.forcedShift = mapped.shift;
    this.forcedCell = mapped.cell;
    return true;
  }

  /** Decode a host key into the matrix; true when consumed. */
  handleEvent(event: HostKeyEvent, down: boolean): boolean {
    if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
      this.hostShift = down;
      return true;
    }
    this.hostShift = event.shift;

    const added = this.extra[event.code];
    if (added) {
      this.setCell(added[0], added[1], down);
      return true;
    }
    const named = this.physical[event.code];
    if (named && !/^Key[A-Z]$/.test(event.code)) {
      this.setCell(named[0], named[1], down);
      return true;
    }
    const mapped = this.held.get(event.code) ??
      (event.key.length === 1 && !/^[A-Za-z]$/.test(event.key) ? this.characters[event.key] : undefined);
    if (mapped) {
      this.setCell(mapped.cell[0], mapped.cell[1], down);
      if (down) {
        this.held.set(event.code, mapped);
        this.forcedShift = mapped.shift;
        this.forcedCell = mapped.cell;
      } else {
        this.held.delete(event.code);
        if (this.forcedCell === mapped.cell) {
          this.forcedShift = null;
          this.forcedCell = null;
        }
      }
      return true;
    }
    if (named) {
      this.setCell(named[0], named[1], down);
      return true;
    }
    return false;
  }

  anyPressed(): boolean {
    return this.cols.some((c) => c !== 0) || this.shiftDown;
  }

  releaseAll(): void {
    this.held.clear();
    this.cols.fill(0);
    this.hostShift = false;
    this.forcedShift = null;
    this.forcedCell = null;
  }
}
