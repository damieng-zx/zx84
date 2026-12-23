/**
 * The mask tile has to be neutral (white stays white) and honest about its
 * mean (the tube shader divides by it to keep the picture's brightness).
 */

import { describe, it, expect } from 'vitest';
import { buildMaskTile, fittedTriad, pairedStrength, triadPixels, type MaskTile } from '@/display/mask-tile.ts';
import { MASK_APERTURE, MASK_LCD, MASK_NONE, MASK_SHADOW, MASK_SLOT } from '@/display/look.ts';

const TUBE_MASKS = [MASK_SHADOW, MASK_APERTURE, MASK_SLOT];
const TRIADS = [3, 4, 5, 6, 7, 9, 12, 24];

function channelMeans(t: MaskTile): number[] {
  const sums = [0, 0, 0];
  for (let i = 0; i < t.data.length; i += 4) for (let c = 0; c < 3; c++) sums[c] += t.data[i + c];
  return sums.map(s => s / (t.width * t.height * 255));
}
const at = (t: MaskTile, x: number, y: number) => Array.from(t.data.slice((y * t.width + x) * 4, (y * t.width + x) * 4 + 3));

describe('buildMaskTile', () => {
  it('passes as much red as green as blue, at any size', () => {
    for (const mask of TUBE_MASKS) for (const triad of TRIADS) {
      const m = channelMeans(buildMaskTile(mask, triad)!);
      expect(Math.max(...m) - Math.min(...m), `mask ${mask}, triad ${triad}: ${m}`).toBeLessThan(0.006);
    }
  });

  it('lights every colour as brightly at its peak, or bright whites clip to a tint', () => {
    for (const mask of TUBE_MASKS) for (const triad of TRIADS) {
      const t = buildMaskTile(mask, triad)!;
      const peaks = [0, 1, 2].map(c => Math.max(...Array.from(t.data).filter((_, i) => i % 4 === c)));
      expect(Math.min(...peaks) / Math.max(...peaks), `mask ${mask}, triad ${triad}: ${peaks}`).toBeGreaterThan(0.85);
    }
  });

  it('reports its true mean, short of 1 so there is a pattern to see', () => {
    for (const mask of TUBE_MASKS) for (const triad of TRIADS) {
      const t = buildMaskTile(mask, triad)!;
      expect(t.mean).toBeCloseTo(channelMeans(t).reduce((a, b) => a + b) / 3, 6);
      expect(t.mean).toBeGreaterThan(0.1);
      expect(t.mean).toBeLessThan(0.5);
    }
  });

  it('a three-pixel aperture grille is one pure pixel per colour', () => {
    const t = buildMaskTile(MASK_APERTURE, 3)!;
    expect([t.width, t.height]).toEqual([3, 1]);
    expect([at(t, 0, 0), at(t, 1, 0), at(t, 2, 0)]).toEqual([[255, 0, 0], [0, 255, 0], [0, 0, 255]]);
  });

  it('slots in neighbouring triads are staggered: a bridge in one is open in the next', () => {
    const t = buildMaskTile(MASK_SLOT, 6)!;
    const red = (x: number) => Array.from({ length: t.height }, (_, y) => at(t, x, y)[0]);
    const left = red(0), right = red(6);
    const half = t.height / 2;
    expect(Math.min(...left)).toBeLessThan(Math.max(...left));
    expect(right).toEqual([...left.slice(half), ...left.slice(0, half)]);
  });

  it('there is no phosphor pattern for no mask, or for a grid over the emulated pixels', () => {
    expect(buildMaskTile(MASK_NONE, 3)).toBeNull();
    expect(buildMaskTile(MASK_LCD, 3)).toBeNull();
  });
});

describe('triadPixels', () => {
  // The sizes these tubes had at 2x on a Spectrum when they were judged by eye.
  it('draws a studio, a home computer and an arcade tube at 3, 4 and 5 pixels', () => {
    expect([0.25, 0.64, 0.82].map(triadPixels)).toEqual([3, 4, 5]);
  });

  it('never goes below a pixel per colour', () => {
    expect(triadPixels(0.2)).toBe(3);
  });
});

describe('fittedTriad', () => {
  it('pairs up the finest grille at one or two pixels to a line, and nothing else', () => {
    for (const px of [1, 2]) expect(fittedTriad(MASK_APERTURE, 0.25, px), `${px}x`).toBe(2);
    for (const px of [3, 4]) expect(fittedTriad(MASK_APERTURE, 0.25, px), `${px}x`).toBe(3);
    expect(fittedTriad(MASK_APERTURE, 0.82, 2)).toBe(5);
    expect(fittedTriad(MASK_SLOT, 0.25, 2)).toBe(3);
    expect(fittedTriad(MASK_SHADOW, 0.25, 2)).toBe(3);
  });

  it('a pair is magenta then green, so any two pixels side by side have all three colours', () => {
    const t = buildMaskTile(MASK_APERTURE, 2)!;
    expect([t.width, t.height, t.mean]).toEqual([2, 1, 0.5]);
    expect([at(t, 0, 0), at(t, 1, 0)]).toEqual([[255, 0, 255], [0, 255, 0]]);
  });

  it('a pair keeps the contrast of three: lit over unlit is 1 + s(1/mean - 1) over 1 - s', () => {
    // At 0.4, three stripes (mean 1/3) give 1.8 / 0.6 = 3; a pair (mean 1/2) needs 1.5 / 0.5.
    expect(pairedStrength(0.4)).toBeCloseTo(0.5, 10);
    expect([pairedStrength(0), pairedStrength(1)]).toEqual([0, 1]);
  });
});
