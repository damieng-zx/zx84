/**
 * Alias-free resampling of a waveform made of steps.
 *
 * A sound generator's output holds one level until something toggles, at
 * instants far finer than the host's sample period. Reading it once per sample
 * folds every harmonic above Nyquist back into the audible band. This does what
 * "oversample, low-pass, decimate" would, but only spends time where the level
 * moves: each step is laid into the output as a windowed-sinc low-pass's
 * response to a step at that exact instant. A steady level costs nothing.
 *
 * The filter is a Kaiser-windowed sinc centred on Nyquist and `TAPS` output
 * samples long. At 48 kHz it is flat to about 20 kHz and about 80 dB down by
 * 28 kHz, so whatever still folds lands above 20 kHz. The kernel is defined in
 * output samples, so one table serves every rate. It delays the signal by
 * `BAND_LIMITED_DELAY` samples (a third of a millisecond at 48 kHz).
 */

/** Kernel length in output samples; a power of two, for the ring index. */
const TAPS = 32;
const MASK = TAPS - 1;

/** The filter's delay in output samples. */
export const BAND_LIMITED_DELAY = (TAPS - 1) / 2;

/** Sub-sample positions tabulated; values between two are interpolated. */
const PHASES = 128;

/** Kaiser window shape for 80 dB of stopband: 0.1102 * (80 - 8.7). */
const KAISER_BETA = 7.857;

/** Zeroth-order modified Bessel function of the first kind (power series). */
function besselI0(x: number): number {
  let sum = 1;
  let term = 1;
  for (let n = 1; term > sum * 1e-12; n++) {
    term *= (x / (2 * n)) ** 2;
    sum += term;
  }
  return sum;
}

/**
 * `PHASES + 1` rows of `TAPS` increments: row `p` is how far the filtered step
 * moves in each output sample when the step fell `p / PHASES` of a sample
 * before the first. They are differences of the filter's step response (its
 * impulse response integrated), not samples of the impulse response itself:
 * summing those would lift the treble, by 1.6 dB at 16 kHz.
 */
const KERNEL = (() => {
  // The step response, `PHASES` points per output sample.
  const half = (TAPS - 1) / 2;
  const impulse = (i: number): number => {
    const t = i / PHASES - half;
    if (Math.abs(t) >= half) return 0;
    const sinc = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
    return sinc * besselI0(KAISER_BETA * Math.sqrt(1 - (t / half) ** 2));
  };
  const response = new Float64Array(TAPS * PHASES + 1);
  for (let i = 1; i < response.length; i++) {
    response[i] = response[i - 1] + (impulse(i - 1) + impulse(i)) / 2;
  }
  const height = response[response.length - 1];

  const table = new Float64Array((PHASES + 1) * TAPS);
  for (let phase = 0; phase <= PHASES; phase++) {
    for (let k = 0; k < TAPS; k++) {
      const i = k * PHASES + phase;
      table[phase * TAPS + k] = (response[i] - (i < PHASES ? 0 : response[i - PHASES])) / height;
    }
  }
  return table;
})();

/** One audio channel. Call `set` as the level moves, then `next` once per
 *  output sample. */
export class BandLimitedStep {
  /** Changes still to be applied to the next `TAPS` output samples. */
  private readonly pending = new Float64Array(TAPS);
  private pos = 0;
  /** The input level, and the filtered level it is heading for. */
  private input = 0;
  private level = 0;
  /** False until the first level arrives, which is a starting point, not a step. */
  private started = false;

  reset(): void {
    this.pending.fill(0);
    this.pos = 0;
    this.input = 0;
    this.level = 0;
    this.started = false;
  }

  /**
   * The input is at `value` from `age` output samples (0 to 1) before the
   * output sample that the next `next()` returns.
   */
  set(value: number, age: number): void {
    const delta = value - this.input;
    if (delta === 0 && this.started) return;
    this.input = value;
    if (!this.started) {
      this.started = true;
      this.level = value;
      return;
    }
    const x = age * PHASES;
    const phase = Math.min(PHASES - 1, Math.floor(x));
    const frac = x - phase;
    const row = phase * TAPS;
    for (let k = 0; k < TAPS; k++) {
      const a = KERNEL[row + k];
      this.pending[(this.pos + k) & MASK] += delta * (a + frac * (KERNEL[row + TAPS + k] - a));
    }
  }

  next(): number {
    this.level += this.pending[this.pos];
    this.pending[this.pos] = 0;
    this.pos = (this.pos + 1) & MASK;
    return this.level;
  }
}
