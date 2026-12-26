/**
 * Nc100Keyboard — the NC100's 64 keys as ten bytes, B0h-B9h.
 *
 * The gate array scans the matrix every 10ms and a pressed key sets its bit in
 * one of the ten bytes (active high). Reading B9h acknowledges the key-scan
 * interrupt; that is the I/O decode's business, not this class's.
 *
 * Which physical key owns which bit is not yet established: the I/O
 * specification gives the bytes but not the layout. Until the layout is read
 * out of the firmware's own key table, `handleKeyEvent` claims no host key and
 * the bytes can only be driven with {@link press}.
 */

export const NC100_KEY_ROWS = 10;

export class Nc100Keyboard {
  private readonly rows = new Uint8Array(NC100_KEY_ROWS);

  /** Key byte `row` (0-9), as read from port B0h + row. */
  read(row: number): number { return this.rows[row]; }

  press(row: number, bit: number): void { this.rows[row] |= 1 << bit; }
  release(row: number, bit: number): void { this.rows[row] &= ~(1 << bit); }

  /** Any key is down. */
  get anyDown(): boolean {
    for (let i = 0; i < NC100_KEY_ROWS; i++) if (this.rows[i] !== 0) return true;
    return false;
  }

  reset(): void { this.rows.fill(0); }

  /** Map a host key onto the matrix; false = not a key this keyboard has. */
  handleKeyEvent(_code: string, _down: boolean): boolean { return false; }
}
