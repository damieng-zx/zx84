import { describe, it, expect } from 'vitest';
import { NEUTRAL_KELVIN, whitePointGain } from '@/display/white-point.ts';

/** Chromaticity of a linear sRGB colour. */
function xy([r, g, b]: number[]): [number, number] {
  const X = 0.4124 * r + 0.3576 * g + 0.1805 * b;
  const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const Z = 0.0193 * r + 0.1192 * g + 0.9505 * b;
  return [X / (X + Y + Z), Y / (X + Y + Z)];
}

describe('whitePointGain', () => {
  it('leaves the picture exactly alone at the neutral white', () => {
    expect(whitePointGain(NEUTRAL_KELVIN)).toEqual([1, 1, 1]);
  });

  // CIE daylight illuminants: D50, D75 and the 9300 K television white.
  it.each([[5003, 0.3457, 0.3585], [7504, 0.2990, 0.3149], [9305, 0.28315, 0.29711]])(
    '%i K is the published daylight white', (kelvin, x, y) => {
      const got = xy(whitePointGain(kelvin));
      expect(Math.abs(got[0] - x)).toBeLessThan(0.002);
      expect(Math.abs(got[1] - y)).toBeLessThan(0.002);
    });

  it('only ever takes light away, so white cannot be pushed past full', () => {
    for (let k = 5000; k <= 12000; k += 500) {
      const g = whitePointGain(k);
      expect(Math.max(...g)).toBe(1);
      expect(Math.min(...g)).toBeGreaterThan(0.4);
    }
  });
});
