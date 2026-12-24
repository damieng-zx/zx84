/**
 * Spectrum analyzer maths: FFT bins → band levels → falling bars and peaks.
 *
 * Ported from envyplayer's SpectrumAnalyzerPane. Pure and Web Audio-free, so it
 * can be tested without a browser. Three things differ from the original:
 *
 * - A band reaches half way (geometrically) to each neighbour, so a tone lights
 *   the bar labelled with its own frequency. The original ran each band from the
 *   previous label up to its own, which put a 1 kHz tone in the bar above.
 * - A band shows its loudest bin, not the average of them all. These machines make
 *   a few pure tones at a time, and averaged over the hundreds of bins in a treble
 *   band one of those all but vanishes.
 * - Falls are scaled by elapsed time, so they look the same at any refresh rate.
 */

export const FFT_SIZE = 2048;

/** Bin range of one band: `start` inclusive, `end` exclusive. */
export interface BandRange { start: number; end: number; }

/**
 * The FFT bins each band covers: those whose centre frequency lies between the
 * geometric midpoints to the neighbouring bands. A band too narrow to hold a bin
 * (the lowest ones) takes the nearest instead. Bin 0 is DC and is never used.
 */
export function bandRanges(frequencies: readonly number[], sampleRate: number, fftSize = FFT_SIZE): BandRange[] {
  const binWidth = sampleRate / fftSize;
  const binCount = fftSize / 2;
  const last = frequencies.length - 1;
  return frequencies.map((freq, i) => {
    // The outer bands have one neighbour, so mirror its distance on the open side.
    const below = i > 0 ? frequencies[i - 1] : last > 0 ? freq * freq / frequencies[1] : freq / 4;
    const above = i < last ? frequencies[i + 1] : last > 0 ? freq * freq / frequencies[last - 1] : freq * 4;
    const start = Math.max(1, Math.ceil(Math.sqrt(below * freq) / binWidth));
    const end = Math.min(binCount, Math.ceil(Math.sqrt(freq * above) / binWidth));
    if (end > start) return { start, end };
    const nearest = Math.min(binCount - 1, Math.max(1, Math.round(freq / binWidth)));
    return { start: nearest, end: nearest + 1 };
  });
}

/**
 * Level of each band, 0 to 1, from an AnalyserNode's byte spectrum (which is
 * already in decibels). `boost` lifts the treble by that many dB per octave above
 * 1 kHz, and cuts the bass to match, to flatten the natural slope of music.
 */
export function bandLevels(
  spectrum: Uint8Array, ranges: readonly BandRange[], frequencies: readonly number[],
  boost: number, gain: number, out: Float32Array,
): void {
  for (let i = 0; i < ranges.length; i++) {
    const { start, end } = ranges[i];
    let loudest = 0;
    for (let bin = start; bin < end; bin++) loudest = Math.max(loudest, spectrum[bin]);
    const weight = Math.pow(10, Math.log2(frequencies[i] / 1000) * boost / 20);
    const level = Math.min(1, Math.max(0, loudest / 255 * weight * gain));
    // Squared so the top of the scale takes some reaching.
    out[i] = level * level;
  }
}

/** Fall per 60 Hz frame, as a fraction of full scale. */
const FALL_RATE = 0.08;
const PEAK_FALL_RATE = 0.005;
/** Quieter peaks than this leave no marker behind. */
const PEAK_THRESHOLD = 0.5;

/** One channel's bars: they jump up at once and fall back at a fixed rate. */
export class BandMeter {
  readonly levels: Float32Array;
  readonly peaks: Float32Array;

  constructor(readonly bandCount: number) {
    this.levels = new Float32Array(bandCount);
    this.peaks = new Float32Array(bandCount);
  }

  /** Move toward `targets`; `frames` is the time elapsed in 60ths of a second. */
  update(targets: ArrayLike<number>, frames: number): void {
    const { levels, peaks } = this;
    for (let i = 0; i < this.bandCount; i++) {
      const target = targets[i];
      levels[i] = Math.max(target, levels[i] - FALL_RATE * frames);
      if (target > peaks[i] && target > PEAK_THRESHOLD) peaks[i] = target;
      else peaks[i] = Math.max(0, peaks[i] - PEAK_FALL_RATE * frames);
    }
  }
}

/** A band's label: 60, 1k, 2.5k. */
export function frequencyLabel(freq: number): string {
  if (freq < 1000) return String(freq);
  return `${(freq / 1000).toFixed(1).replace(/\.0$/, '')}k`;
}
