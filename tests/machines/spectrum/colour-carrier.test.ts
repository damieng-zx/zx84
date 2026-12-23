/**
 * The 128K's manual lists "elimination of dot crawl (single crystal operation)":
 * 17.7345 MHz over 4 for the subcarrier and over 2.5 for the pixels. The 48K has
 * a crystal for each, and the Russian clones have a 14 MHz one of their own.
 */
import { describe, expect, it } from 'vitest';
import { Spectrum } from '@/machines/spectrum/spectrum.ts';
import { TIMING_128K } from '@/machines/spectrum/contention.ts';
import type { SpectrumModel } from '@/models.ts';

describe('Spectrum colour carrier', () => {
  it.each<SpectrumModel>(['zx128k', 'zx128kplus2', 'zx128kplus2a', 'zx128kplus3'])('is locked to the pixels on a %s', (model) => {
    const c = new Spectrum(model, null).colourCarrier!;
    expect(c.perPixel).toBeCloseTo((17.7345 / 4) / (17.7345 / 2.5), 10);
    // Two pixels to a T-state.
    expect(c.perLine).toBe(c.perPixel * 2 * TIMING_128K.tStatesPerLine);
    expect(c.perFrame).toBe(c.perPixel * 2 * TIMING_128K.tStatesPerFrame);
    expect([c.perLine % 1, c.perFrame % 1]).toEqual([0, 0]);
  });

  it.each<SpectrumModel>(['zx16k', 'zx48k', 'pentagon128', 'scorpion256', 'tc2048'])('is not on a %s', (model) => {
    expect(new Spectrum(model, null).colourCarrier).toBeUndefined();
  });
});
