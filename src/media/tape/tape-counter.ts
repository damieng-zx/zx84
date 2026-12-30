/**
 * The three-wheel counter of a cassette recorder.
 *
 * A recorder's counter does not measure time. A belt drives it from the
 * take-up reel, so it counts that reel's turns, and the reel turns more slowly
 * as tape winds onto it: the same minute is worth more counts at the start of a
 * side than at the end. Playing pulls tape at a constant speed, so after `t`
 * seconds the pack has the area of the tape wound onto it,
 *
 *   π (r² − hub²) = speed · t · thickness
 *
 * and each turn has added one thickness to the radius, which makes the turns
 * so far (r − hub) / thickness.
 */

/** Compact Cassette tape speed, 1⅞ inches a second, in mm. */
const TAPE_SPEED = 47.625;
/** Radius of the bare hub, in mm. */
const HUB_RADIUS = 11;
/** Thickness of C60 tape, which data cassettes are cut from, in mm. */
const TAPE_THICKNESS = 0.018;
/** Counts for each turn of the reel. Decks differ; about one in two is usual. */
const COUNTS_PER_TURN = 0.5;

/** The wheels go round again after 999. */
export const COUNTER_RANGE = 1000;

/** What the counter has turned through, in counts, `seconds` into the tape. */
export function counterReading(seconds: number): number {
  const wound = TAPE_SPEED * Math.max(0, seconds) * TAPE_THICKNESS / Math.PI;
  const radius = Math.sqrt(HUB_RADIUS * HUB_RADIUS + wound);
  return (radius - HUB_RADIUS) / TAPE_THICKNESS * COUNTS_PER_TURN;
}

/** `value` as the wheels show it: 0 up to 1000, going back from 000 to 999. */
export function wrapCounter(value: number): number {
  const wrapped = value % COUNTER_RANGE;
  // A tiny negative rounds up to the range itself, which is 000.
  const positive = wrapped < 0 ? wrapped + COUNTER_RANGE : wrapped;
  return positive >= COUNTER_RANGE ? 0 : positive;
}

/**
 * Where the hundreds, tens and units wheels stand, each 0 up to 10. The units
 * wheel turns all the time; each of the others is carried round one place by
 * its neighbour while that goes from 9 to 0.
 */
export function counterWheels(value: number): [hundreds: number, tens: number, units: number] {
  const v = wrapCounter(value);
  const units = v % 10;
  const carryTens = Math.max(0, units - 9);
  const tens = Math.floor(v / 10) % 10 + carryTens;
  const hundreds = Math.floor(v / 100) + Math.max(0, tens - 9);
  return [hundreds, tens, units];
}
