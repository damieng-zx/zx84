/** lcd.ts: how slow a panel is, and what of its pixels can be drawn. */

import { describe, expect, it } from 'vitest';
import { ditherShift, PANELS, panelColors, parsePanel, pixelPattern, responseLag, SUBPIXELS_NONE, SUBPIXELS_RGB } from '@/display/lcd.ts';

describe('responseLag', () => {
  it('takes the quoted time to go from 10% to 90%', () => {
    // 100 ms is five frames at 50 Hz, over which 0.9 left has to become 0.1.
    expect(0.9 * responseLag(100, 50) ** 5).toBeCloseTo(0.1, 10);
  });

  it('is nothing for a panel with no delay', () => {
    expect(responseLag(0, 50)).toBe(0);
  });
});

describe('pixelPattern', () => {
  it('draws nothing when neither part is wanted', () => {
    expect(pixelPattern(0, SUBPIXELS_NONE, 4)).toEqual({ strength: 0, gap: 0, stripes: 0 });
  });

  it('a grid alone has its full gap at any strength', () => {
    for (const grid of [0.1, 1]) expect(pixelPattern(grid, SUBPIXELS_NONE, 4)).toEqual({ strength: grid, gap: 0.2, stripes: 0 });
  });

  it('stripes alone leave no gap', () => {
    const p = pixelPattern(0, SUBPIXELS_RGB, 4);
    expect([p.gap, p.stripes]).toEqual([0, 1]);
    expect(p.strength).toBeGreaterThan(0);
  });

  it('has no stripes where they would band the picture: below 2 output pixels, or just over', () => {
    const stripes = (px: number) => { const p = pixelPattern(0, SUBPIXELS_RGB, px); return p.strength * p.stripes; };
    for (const px of [0.5, 1, 1.87]) expect(stripes(px), `${px}`).toBe(0);
    expect(stripes(2)).toBe(stripes(3));
    expect(stripes(2.2)).toBeLessThan(stripes(2.8));
    expect(stripes(6)).toBe(stripes(3));
  });
});

describe('ditherShift', () => {
  it('brings every dot of the pattern to every place in a cell, at any scale', () => {
    for (let px = 1; px <= 12; px++) for (let place = 0; place < px; place++) {
      const dots = new Set([0, 1, 2, 3].map(cell => (cell * px + place + cell * ditherShift(px)) % 4));
      expect(dots.size, `${px} pixels, place ${place}`).toBe(4);
    }
  });
});

describe('panels', () => {
  it('every one offered is known, and only the monochrome LCDs have two colours', () => {
    for (const { id } of PANELS) {
      expect(parsePanel(id)).toBe(id);
      expect(panelColors(id) === null, id).toBe(id === 'color' || id === 'plasma');
    }
    expect(parsePanel('constructor')).toBe('color');
  });
});
