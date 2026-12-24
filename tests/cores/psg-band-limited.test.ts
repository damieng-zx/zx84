import { describe, expect, it } from 'vitest';
import { AY3891x } from '@/cores/ay-3-8910.ts';
import { Sn76489 } from '@/cores/sn76489.ts';
import type { PsgAntialiasMode } from '@/cores/psg-output.ts';
import { BAND_LIMITED_DELAY, BandLimitedStep } from '@/utils/band-limited-step.ts';

// The 'bandlimited' resampler is judged against what the chip's waveform is
// known to contain. A square wave of frequency f swinging between 0 and V has
// energy at f, 3f, 5f... and nowhere else, with a fundamental of amplitude
// 2V/pi. Anything between the harmonics was put there by the resampler.

const N = 16384;
const AY_CLOCK = 1773400;

/** Power spectrum, Blackman-Harris windowed (sidelobes below -92 dB). */
function spectrum(x: number[]): Float64Array {
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const mean = x.reduce((a, b) => a + b, 0) / N;
  for (let i = 0; i < N; i++) {
    const p = (2 * Math.PI * i) / N;
    const w = 0.35875 - 0.48829 * Math.cos(p) + 0.14128 * Math.cos(2 * p) - 0.01168 * Math.cos(3 * p);
    let j = 0;
    for (let b = 1, r = N >> 1; b < N; b <<= 1, r >>= 1) if (i & b) j |= r;
    re[j] = (x[i] - mean) * w;
  }
  for (let len = 2; len <= N; len <<= 1) {
    const half = len >> 1;
    for (let k = 0; k < half; k++) {
      const c = Math.cos((-2 * Math.PI * k) / len);
      const s = Math.sin((-2 * Math.PI * k) / len);
      for (let a = k; a < N; a += len) {
        const b = a + half;
        const xr = re[b] * c - im[b] * s;
        const xi = re[b] * s + im[b] * c;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
  const out = new Float64Array(N / 2);
  for (let i = 0; i < out.length; i++) out[i] = re[i] ** 2 + im[i] ** 2;
  return out;
}

/** Energy between the harmonics of `freq` in 50 Hz - 16 kHz, in dB relative to
 *  the fundamental. */
function spuriousDb(x: number[], freq: number, rate: number): number {
  const p = spectrum(x);
  const bin = rate / N;
  let fundamental = 0;
  let spurious = 0;
  for (let i = Math.ceil(50 / bin); i * bin < 16000; i++) {
    const h = Math.max(1, Math.round((i * bin) / freq));
    if (Math.abs(i * bin - h * freq) > 6 * bin) spurious += p[i];
    else if (h === 1) fundamental += p[i];
  }
  return 10 * Math.log10(spurious / fundamental);
}

/** Amplitude of the sine at `freq`, by windowed correlation. */
function amplitudeAt(x: number[], freq: number, rate: number): number {
  let re = 0;
  let im = 0;
  for (let i = 0; i < x.length; i++) {
    const w = 1 - Math.cos((2 * Math.PI * i) / x.length);
    re += x[i] * w * Math.cos((2 * Math.PI * freq * i) / rate);
    im += x[i] * w * Math.sin((2 * Math.PI * freq * i) / rate);
  }
  return (2 * Math.hypot(re, im)) / x.length;
}

function ayTone(mode: PsgAntialiasMode, period: number, rate: number): AY3891x {
  const ay = new AY3891x(AY_CLOCK, rate, 'MONO');
  ay.dcBlocking = false;
  ay.antialias = mode;
  ay.writeRegister(0, period);
  ay.writeRegister(7, 0b00111110); // tone A only
  ay.writeRegister(8, 15);         // full volume
  return ay;
}

function snTone(mode: PsgAntialiasMode, period: number): Sn76489 {
  const psg = new Sn76489(4_000_000, 48000, 'mtx');
  psg.setDcBlocking(false);
  psg.antialias = mode;
  psg.write(0x80 | (period & 0x0F));
  psg.write(period >> 4);
  psg.write(0x90); // channel 0 at full volume
  // The power-on count of 0x400 ticks has to run out first.
  for (let i = 0; i < 300; i++) psg.generateSample();
  return psg;
}

const take = (make: () => number, n = N) => Array.from({ length: n }, make);

describe('BandLimitedStep', () => {
  it('settles on exactly the new level, with nothing before the kernel starts', () => {
    const s = new BandLimitedStep();
    s.set(0, 0);
    s.set(1, 0.3);
    const out = take(() => s.next(), 40);
    expect(Math.abs(out[0])).toBeLessThan(1e-3);
    expect(out[39]).toBeCloseTo(1, 12);
  });

  it('places the step by its age: an older step arrives earlier by that fraction', () => {
    // Summing how far each sample falls short of the final level measures when
    // a symmetric step crosses its midpoint, plus half a sample for the grid.
    const arrival = (age: number) => {
      const s = new BandLimitedStep();
      s.set(0, 0);
      s.set(1, age);
      return take(() => 1 - s.next(), 40).reduce((a, b) => a + b, 0);
    };
    for (const age of [0, 0.123, 0.5, 0.877]) {
      expect(arrival(age)).toBeCloseTo(BAND_LIMITED_DELAY - age + 0.5, 4);
    }
  });

  it('takes the first level as a starting point, not as a step', () => {
    const s = new BandLimitedStep();
    s.set(0.5, 0.5);
    expect(take(() => s.next(), 3)).toEqual([0.5, 0.5, 0.5]);
  });

  it('does not drift: the level is still exact after a million steps', () => {
    const s = new BandLimitedStep();
    s.set(0, 0);
    for (let i = 1; i <= 1_000_000; i++) {
      s.set(i & 1 ? 0.7083 : 0.1347, (i * 0.6180339887) % 1);
      if ((i & 3) === 0) s.next();
    }
    s.set(0.25, 0);
    const out = take(() => s.next(), 40);
    expect(out[39]).toBeCloseTo(0.25, 9);
  });
});

describe('AY-3-8910 — band-limited output', () => {
  // Tone frequency is clock / (16 * period).
  for (const rate of [44100, 48000]) {
    for (const period of [100, 25, 13, 9]) {
      const freq = AY_CLOCK / 16 / period;
      it(`has no false tones on a ${Math.round(freq)} Hz note at ${rate} Hz`, () => {
        const ay = ayTone('bandlimited', period, rate);
        expect(spuriousDb(take(() => ay.generateSample()), freq, rate)).toBeLessThan(-65);
      });
    }
  }

  it('the measurement does see aliasing: point-sampling a 4434 Hz note is worse than -20 dB', () => {
    const ay = ayTone('none', 25, 48000);
    expect(spuriousDb(take(() => ay.generateSample()), AY_CLOCK / 16 / 25, 48000)).toBeGreaterThan(-20);
  });

  it('keeps notes at full strength up to 16 kHz', () => {
    // One channel of three in mono peaks at 0.25, so the fundamental is 0.5/pi.
    for (const period of [100, 25, 13, 9, 7]) {
      const ay = ayTone('bandlimited', period, 48000);
      const got = amplitudeAt(take(() => ay.generateSample()), AY_CLOCK / 16 / period, 48000);
      expect(Math.abs(20 * Math.log10(got / (0.5 / Math.PI))), `period ${period}`).toBeLessThan(0.1);
    }
  });

  it('turns a 110 kHz tone into its average level, half the peak', () => {
    const ay = ayTone('bandlimited', 1, 48000);
    const out = take(() => ay.generateSample(), 512).slice(64);
    for (const v of out) expect(Math.abs(v - 0.125)).toBeLessThan(0.0005);
  });

  it('gives each stereo side its own channels', () => {
    const ay = ayTone('bandlimited', 25, 48000);
    ay.setStereoMode('ABC'); // tone A is hard left
    const left: number[] = [];
    for (let i = 0; i < N; i++) {
      const s = ay.generateSampleStereo();
      left.push(s.left);
      expect(s.right).toBe(0);
    }
    expect(spuriousDb(left, AY_CLOCK / 16 / 25, 48000)).toBeLessThan(-65);
  });

  it('switching to it while a level is held makes no click', () => {
    const ay = ayTone('none', 0, 48000);
    ay.writeRegister(7, 0b00111111); // everything off: channel A sits at its volume
    for (let i = 0; i < 10; i++) ay.generateSample();
    ay.antialias = 'bandlimited';
    for (const v of take(() => ay.generateSample(), 64)) expect(v).toBeCloseTo(0.25, 12);
  });
});

describe('SN76489 — band-limited output', () => {
  // Tone frequency is clock / (32 * period).
  for (const period of [100, 28, 13, 10]) {
    const freq = 4_000_000 / 32 / period;
    it(`has no false tones on a ${Math.round(freq)} Hz note`, () => {
      const psg = snTone('bandlimited', period);
      expect(spuriousDb(take(() => psg.generateSample()), freq, 48000)).toBeLessThan(-65);
    });
  }

  it('filters the split stereo path as well', () => {
    const psg = snTone('bandlimited', 28);
    psg.setStereoMode('ABC');
    const left = take(() => psg.generateSampleStereo().left);
    expect(spuriousDb(left, 4_000_000 / 32 / 28, 48000)).toBeLessThan(-65);
  });

  it('averages an ultrasonic tone to silence, as its output is centred on zero', () => {
    const psg = snTone('bandlimited', 1); // 125 kHz
    for (const v of take(() => psg.generateSample(), 512).slice(64)) {
      expect(Math.abs(v)).toBeLessThan(0.0005);
    }
  });
});
