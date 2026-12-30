/**
 * The TI-99/4A's two joysticks, which share a socket. They are columns 6 and 7
 * of the keyboard, on rows 0 to 4, low for a contact that is closed.
 */

/** The row of each contact. */
const ROWS: Readonly<Record<string, number>> = { fire: 0, fire1: 0, left: 1, right: 2, down: 3, up: 4 };
export const FIRST_STICK_COLUMN = 6;

export class Ti99Joysticks {
  /** What holds each contact down, by player: a key, a gamepad and the
   *  on-screen pad may all hold the same one. */
  private readonly held = [new Set<string>(), new Set<string>()];
  private readonly rows = [0, 0];

  press(direction: string, down: boolean, player: number, source = ''): void {
    const row = ROWS[direction];
    if (row === undefined || player < 0 || player > 1) return;
    const held = this.held[player], key = `${row}:${source}`;
    if (down) held.add(key);
    else held.delete(key);
    this.rows[player] = [...held].reduce((bits, k) => bits | (1 << Number(k[0])), 0);
  }

  /** The rows pulled low with `column` picked: bit n for row n. */
  lowRows(column: number): number { return column < FIRST_STICK_COLUMN ? 0 : this.rows[column - FIRST_STICK_COLUMN]; }

  releaseAll(): void {
    for (const held of this.held) held.clear();
    this.rows.fill(0);
  }
}
