/** How the tape counter's drums get from one reading to another. */

/** Fastest the counter winds, in counts a second. */
const TOP_SPEED = 160;
/** How quickly it gets up to speed, in counts a second, each second. */
const RUN_UP = 480;
/** How hard it closes on a reading: the share of the distance, each second. */
const PULL = 8;
/** Close enough to have arrived, in counts. */
const ARRIVED = 0.002;
/** Longest step taken at once, so a tab left in the background does not leap. */
const LONGEST_STEP = 0.05;

/**
 * Turn the counter from `value`, moving at `speed` counts a second, towards
 * `target` for `dt` seconds. It runs up to speed, never past TOP_SPEED, and
 * slows into the reading without going beyond it.
 */
export function windCounter(value: number, speed: number, target: number, dt: number): { value: number; speed: number } {
  const step = Math.min(Math.max(dt, 0), LONGEST_STEP);
  const left = target - value;
  if (Math.abs(left) < ARRIVED) return { value: target, speed: 0 };
  const wanted = Math.sign(left) * Math.min(Math.abs(left) * PULL, TOP_SPEED);
  // Turning the other way starts from a standstill.
  const from = speed * wanted < 0 ? 0 : Math.abs(speed);
  const next = Math.sign(left) * Math.min(Math.abs(wanted), from + RUN_UP * step);
  return { value: value + next * step, speed: next };
}

/** How long the reset button takes to bring the drums to 0, in seconds. */
export const SNAP_SECONDS = 0.18;

/**
 * Where a drum that stood at `from` (0 up to 10) is `seconds` after the reset
 * button was pressed. The button drives a cam on every drum, which knocks it
 * round to 0 by whichever way is shorter: 3 goes back, 8 goes on through 9. All
 * the drums take the same time, however far each has to go.
 */
export function snapDrum(from: number, seconds: number): number {
  const left = 1 - Math.min(Math.max(seconds / SNAP_SECONDS, 0), 1);
  const home = from > 5 ? 10 : 0;
  return home + (from - home) * left ** 3;
}
