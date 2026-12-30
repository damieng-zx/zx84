/**
 * The TIA's moving objects: two players, two missiles and the ball.
 *
 * An object has no position register. It has a counter of its own, 40 steps of
 * four phases, that ticks once a colour clock while the line is not blanked, so
 * it comes round every 160 clocks: once a line, at the same place. Resetting it
 * (`strobe`) puts the object where the beam is; ticking it more often than the
 * line does (HMOVE) moves it left.
 *
 * The logic is two-phase: a value is taken as phase 2 ends and comes out two
 * clocks later, at phase 0, where the step also changes.
 */

import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

const STEPS = 40;
/** A reset leaves the phase here, two clocks before step 0. */
const RESET_PHASE = 2;

const MAIN = 1, COPY = 2;
/**
 * What starts at each step, by the three copy bits of NUSIZ: the object itself
 * as the counter comes round, and copies 16, 32 and 64 clocks later. (Sizes 5
 * and 7 are the wide players, with no copies.)
 */
const STARTS = new Uint8Array(8 * STEPS);
for (let copies = 0; copies < 8; copies++) STARTS[copies * STEPS + STEPS - 1] = MAIN;
for (const [copies, steps] of [[1, [3]], [2, [7]], [3, [3, 7]], [4, [15]], [6, [7, 15]]] as const) {
  for (const step of steps) STARTS[copies * STEPS + step] = COPY;
}

/** The counter every object has. */
abstract class TiaObject {
  step = 0;
  phase = 0;
  /** Reset: the next step is 0, whatever this one is. */
  resetting = false;
  /** What will start at the next step (MAIN or COPY), or 0. */
  next = 0;
  /** The copy bits of NUSIZ, 0-7; the ball has none. */
  copies = 0;

  /** The program has asked for the object here. */
  strobe(): void {
    this.phase = RESET_PHASE;
    this.resetting = true;
  }

  /** Ticks since the counter was last at 0, or less than 0 on its way there from
   *  a reset. */
  get count(): number { return this.resetting ? this.phase - 4 : this.step * 4 + this.phase; }

  protected power(): void {
    this.step = this.phase = this.next = this.copies = 0;
    this.resetting = false;
  }

  saveState(w: StateWriter): void {
    w.u8(this.step); w.u8(this.phase); w.bool(this.resetting); w.u8(this.next); w.u8(this.copies);
  }

  loadState(r: StateReader): void {
    this.step = r.u8() % STEPS; this.phase = r.u8() & 3; this.resetting = r.bool(); this.next = r.u8(); this.copies = r.u8() & 7;
  }
}

/** A missile, or the ball: a block 1, 2, 4 or 8 clocks wide. */
export class Shot extends TiaObject {
  /** Clocks from the counter being at 0 to the first pixel. */
  readonly drawnAfter = 0;
  /** The step that draws, and the one after it for a block 8 wide. */
  first = false;
  second = false;
  width = 1;
  enabled = false;
  /** RESMP: hidden, and held to the middle of its player. */
  locked = false;

  /** The ball is drawn as soon as it is reset; a missile not until the counter
   *  next comes round. */
  constructor(private readonly drawnOnReset: boolean) { super(); }

  reset(): void {
    this.power();
    this.first = this.second = this.enabled = this.locked = false;
    this.width = 1;
  }

  /** Whether it is lit, before this clock's tick. */
  get lit(): boolean {
    return this.enabled && !this.locked && (this.first ? this.phase < this.width : this.second && this.width === 8);
  }

  tick(): void {
    const phase = this.phase = (this.phase + 1) & 3;
    if (phase === 3) {
      this.next = this.drawnOnReset && this.resetting ? MAIN : STARTS[this.copies * STEPS + this.step];
    } else if (phase === 0) {
      this.second = this.first;
      this.first = this.next !== 0;
      this.step = this.resetting || this.step === STEPS - 1 ? 0 : this.step + 1;
      this.resetting = false;
    }
  }

  override saveState(w: StateWriter): void {
    super.saveState(w);
    w.bool(this.first); w.bool(this.second); w.u8(this.width); w.bool(this.enabled); w.bool(this.locked);
  }

  override loadState(r: StateReader): void {
    super.loadState(r);
    this.first = r.bool(); this.second = r.bool(); this.width = r.u8(); this.enabled = r.bool(); this.locked = r.bool();
  }
}

/** A player: eight pixels, one, two or four clocks wide each. */
export class Player extends TiaObject {
  /** The step that starts the drawing. */
  starting = false;
  /** Drawing, and which pixel comes next. */
  active = false;
  scan = 0;
  /** The pixel count goes on at the next tick. A wide player skips some. */
  counting = true;
  /** Drawing a copy, not the player itself. */
  isCopy = false;
  /** This clock's pixel. */
  lit = false;
  /** The byte being drawn, and which way round. */
  graphics = 0;
  reflected = false;

  reset(): void {
    this.power();
    this.starting = this.active = this.isCopy = this.lit = this.reflected = false;
    this.counting = true;
    this.scan = this.graphics = 0;
  }

  /** Clocks from the counter being at 0 to the first pixel. */
  get drawnAfter(): number { return this.copies === 5 || this.copies === 7 ? 2 : 1; }

  /** At the player's middle, where a locked missile is reset to. */
  get centred(): boolean { return this.scan === 1 && this.counting && !this.isCopy; }

  tick(): void {
    this.lit = this.active && ((this.graphics >> (this.reflected ? this.scan : 7 - this.scan)) & 1) !== 0;
    if (this.counting) {
      if (this.active) {
        this.scan = (this.scan + 1) & 7;
        if (this.scan === 0 && !this.starting) this.active = false;
      } else if (this.starting) this.active = true;
    }
    this.counting = this.copies === 5 ? (this.phase & 1) === 0 : this.copies === 7 ? this.phase === 0 : true;

    const phase = this.phase = (this.phase + 1) & 3;
    if (phase === 3) {
      this.next = STARTS[this.copies * STEPS + this.step];
    } else if (phase === 0) {
      this.starting = this.next !== 0;
      const wraps = this.resetting || this.step === STEPS - 1;
      if (this.next === COPY) this.isCopy = true;
      else if (wraps) this.isCopy = false;
      this.step = wraps ? 0 : this.step + 1;
      this.resetting = false;
    }
  }

  override saveState(w: StateWriter): void {
    super.saveState(w);
    w.bool(this.starting); w.bool(this.active); w.u8(this.scan); w.bool(this.counting);
    w.bool(this.isCopy); w.bool(this.lit); w.u8(this.graphics); w.bool(this.reflected);
  }

  override loadState(r: StateReader): void {
    super.loadState(r);
    this.starting = r.bool(); this.active = r.bool(); this.scan = r.u8() & 7; this.counting = r.bool();
    this.isCopy = r.bool(); this.lit = r.bool(); this.graphics = r.u8(); this.reflected = r.bool();
  }
}
