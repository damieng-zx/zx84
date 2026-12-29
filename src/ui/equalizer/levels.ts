/**
 * The sound behind the equalizer's faders: how loud it is across the bands, before
 * the tone controls and after them. Pure and Web Audio-free.
 *
 * Only the sound going in is measured. What comes out is that plus the filters' own
 * response, so the gap between the two is exactly what the faders are doing, and
 * not also balance, width, or one measurement being a moment behind the other.
 */

import { EQ_FREQUENCIES } from '@/equalizer.ts';
import { MAX_DB, MIN_DB } from '@/ui/analyzer/tap.ts';
import type { BandRange } from '@/ui/analyzer/bands.ts';

/** Points across each band's width. */
const PER_BAND = 3;
/** How many points lie outside the first and last faders, on each side. */
const OUTSIDE = 2;

/** Where each point lies, counted in bands: 0 is the first fader, 1 the second. */
export const TRACE_POSITIONS: readonly number[] = Array.from(
  { length: (EQ_FREQUENCIES.length - 1) * PER_BAND + 1 + 2 * OUTSIDE }, (_, i) => (i - OUTSIDE) / PER_BAND);

/** Hz at each point. */
export const TRACE_FREQUENCIES: readonly number[] = TRACE_POSITIONS.map((at) => {
  const band = Math.min(EQ_FREQUENCIES.length - 2, Math.max(0, Math.floor(at)));
  const low = EQ_FREQUENCIES[band];
  return low * (EQ_FREQUENCIES[band + 1] / low) ** (at - band);
});

/** The levels at the bottom and top of the glass, in dB. */
const FLOOR = -60;
const CEILING = -12;
/** dB per octave the treble is lifted about 1 kHz, and the bass cut. Music falls
 *  away at about this rate, so it comes out level. */
const TILT = 3;
/** Within this many dB of the floor the tone controls count for less and less, so
 *  boosting silence shows nothing. */
const FADE_IN = 12;
/** Seconds to get most of the way up to a louder sound. */
const ATTACK = 0.03;
/** dB a second that it falls back at. */
const FALL = 60;

const tilt = TRACE_FREQUENCIES.map(hz => TILT * Math.log2(hz / 1000));
const height = (dB: number): number => Math.min(1, Math.max(0, (dB - FLOOR) / (CEILING - FLOOR)));

export class SoundLevels {
  /** Height of each point, 0 to 1, without the tone controls and with them. */
  readonly before = new Float32Array(TRACE_POSITIONS.length);
  readonly after = new Float32Array(TRACE_POSITIONS.length);
  private readonly levels = TRACE_POSITIONS.map(() => FLOOR);

  /** Take in an AnalyserNode's byte spectrum. `ranges` are the bins of each point,
   *  `gains` the dB the tone controls add there, `elapsed` the seconds since last. */
  update(spectrum: Uint8Array, ranges: readonly BandRange[], gains: readonly number[], elapsed: number): void {
    const rise = 1 - Math.exp(-elapsed / ATTACK);
    this.levels.forEach((level, i) => {
      let loudest = 0;
      const range = ranges[i];
      if (range) for (let bin = range.start; bin < range.end; bin++) loudest = Math.max(loudest, spectrum[bin]);
      const heard = Math.max(FLOOR, MIN_DB + loudest / 255 * (MAX_DB - MIN_DB) + tilt[i]);
      const now = heard > level ? level + (heard - level) * rise : Math.max(heard, level - FALL * elapsed);
      this.levels[i] = now;
      this.before[i] = height(now);
      this.after[i] = height(now + gains[i] * Math.min(1, (now - FLOOR) / FADE_IN));
    });
  }

  get silent(): boolean { return this.levels.every(level => level <= FLOOR); }
}
