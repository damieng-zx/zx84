/**
 * The sound shown behind the equalizer's faders: the filters' response, and how a
 * spectrum becomes heights on the glass.
 */

import { describe, expect, it } from 'vitest';
import { EQ_FREQUENCIES, toneResponse } from '@/equalizer.ts';
import { SoundLevels, TRACE_FREQUENCIES, TRACE_POSITIONS } from '@/ui/equalizer/levels.ts';

describe('toneResponse', () => {
  const tone = { enabled: true, preamp: -3, bands: [5, -4, 12, 2, -1, -12, 1, 3, 4, 7] };

  // Read from Chromium's own BiquadFilterNode.getFrequencyResponse with these gains.
  it.each([
    [48000, [1.829, 1.773, 8.601, -14.671, -8.401, 4.305]],
    [44100, [1.829, 1.773, 8.601, -14.675, -8.404, 4.23]],
  ])('is what the browser\'s filters do at %i Hz', (rate, expected) => {
    toneResponse(tone, [32, 90, 125, 1000, 1400, 16000], rate)
      .forEach((dB, i) => expect(dB).toBeCloseTo(expected[i], 2));
  });

  it('is nothing at all while the equalizer is off', () => {
    expect(toneResponse({ ...tone, enabled: false }, [32, 1000], 48000)).toEqual([0, 0]);
  });

  it('leaves a band above the Nyquist frequency out', () => {
    const bands = [0, 0, 0, 0, 0, 0, 0, 0, 0, 12];
    for (const dB of toneResponse({ enabled: true, preamp: 0, bands }, [1000, 11025, 16000], 22050)) {
      expect(dB).toBeCloseTo(0);
    }
  });
});

describe('trace points', () => {
  it('has one on every fader, at that fader\'s frequency', () => {
    EQ_FREQUENCIES.forEach((hz, band) => {
      const i = TRACE_POSITIONS.findIndex(at => Math.abs(at - band) < 1e-9);
      expect(TRACE_FREQUENCIES[i], `${hz} Hz`).toBeCloseTo(hz, 6);
    });
  });
  it('reaches past both edges of the glass, half a band beyond the end faders', () => {
    expect(TRACE_POSITIONS[0]).toBeLessThan(-0.5);
    expect(TRACE_POSITIONS.at(-1)).toBeGreaterThan(9.5);
  });
});

describe('SoundLevels', () => {
  // The glass runs from -60 to -12 dB. An analyser byte is 65/255 dB above -75, so
  // 153 is -36 dB: half way up at 1 kHz, where the tilt is nothing.
  const HALF = 153;
  const point = (hz: number) => TRACE_FREQUENCIES.findIndex(f => Math.abs(f - hz) < 1e-6);
  const ranges = TRACE_FREQUENCIES.map(() => ({ start: 1, end: 4 }));
  const spectrum = (byte: number) => new Uint8Array([255, 0, byte, 0, 255]);
  const gains = (dB: number) => TRACE_FREQUENCIES.map(() => dB);
  const settled = (byte: number, dB: number) => {
    const levels = new SoundLevels();
    levels.update(spectrum(byte), ranges, gains(dB), 10);
    return levels;
  };
  const K1 = point(1000);

  it('shows the loudest bin of a point and none outside it', () => {
    expect(settled(HALF, 0).before[K1]).toBeCloseTo(0.5);
  });

  it('moves the sound out by the gain, and not the sound in', () => {
    const up = settled(HALF, 6), down = settled(HALF, -12);
    expect([up.before[K1], up.after[K1]]).toEqual([0.5, 0.625]);
    expect([down.before[K1], down.after[K1]]).toEqual([0.5, 0.25]);
  });

  it('tilts by 3 dB an octave about 1 kHz', () => {
    const { before } = settled(HALF, 0);
    expect(before[point(4000)]).toBeCloseTo(0.625);
    expect(before[point(250)]).toBeCloseTo(0.375);
  });

  it('shows nothing for silence, however much it is boosted', () => {
    const levels = settled(0, 24);
    expect(levels.silent).toBe(true);
    expect([...levels.after].every(h => h === 0)).toBe(true);
  });

  it('stays on the glass', () => {
    expect(settled(255, 24).after[K1]).toBe(1);
    expect(settled(HALF, -24).after[K1]).toBe(0);
  });

  it('falls back at 60 dB a second, whatever the frame rate, until silent', () => {
    const slow = settled(HALF, 0), fast = settled(HALF, 0);
    slow.update(spectrum(0), ranges, gains(0), 0.1);
    for (let i = 0; i < 10; i++) fast.update(spectrum(0), ranges, gains(0), 0.01);
    expect(slow.before[K1]).toBeCloseTo(0.375);
    expect(fast.before[K1]).toBeCloseTo(0.375);
    expect(slow.silent).toBe(false);
    slow.update(spectrum(0), ranges, gains(0), 1);
    expect(slow.silent).toBe(true);
  });

  it('is silent before there is any sound to measure', () => {
    const levels = new SoundLevels();
    levels.update(new Uint8Array(4), [], gains(6), 1);
    expect(levels.silent).toBe(true);
  });
});
