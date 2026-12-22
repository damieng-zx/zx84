/**
 * Outlines for sculpted keycaps. Expected corners are worked out by hand from
 * the inset each side is given, not taken from the code.
 */

import { describe, it, expect } from 'vitest';
import {
  clipPath, clipPoints, insetPoints, openingsFor, roundPoints, type Point,
} from '@/ui/components/cap-shape.ts';

const PROFILE = { top: 1, right: 4, bottom: 5, left: 2 };

function expectCorners(actual: readonly Point[], expected: readonly Point[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach(([x, y], i) => {
    expect(actual[i][0], `corner ${i} x`).toBeCloseTo(x, 6);
    expect(actual[i][1], `corner ${i} y`).toBeCloseTo(y, 6);
  });
}

describe('insetPoints', () => {
  it('moves each side of a rectangle in by its own amount', () => {
    expectCorners(
      insetPoints([[0, 0], [40, 0], [40, 30], [0, 30]], PROFILE),
      [[2, 1], [36, 1], [36, 25], [2, 25]],
    );
  });

  it('gives the same shape when the corners run anticlockwise', () => {
    expectCorners(
      insetPoints([[0, 0], [0, 30], [40, 30], [40, 0]], PROFILE),
      [[2, 1], [2, 25], [36, 25], [36, 1]],
    );
  });

  it('moves the notch of an L into the cap, not out of it', () => {
    // Stem 20..60 across the top, foot 0..60 below y = 40. The notch's corner is
    // where a left-facing side (in by 2) meets an upward-facing one (in by 1).
    expectCorners(
      insetPoints([[20, 0], [60, 0], [60, 80], [0, 80], [0, 40], [20, 40]], PROFILE),
      [[22, 1], [56, 1], [56, 75], [2, 75], [2, 41], [22, 41]],
    );
  });

  it('keeps the slope of a wedge', () => {
    // The point of a 45-degree wedge drops, and both slopes stay at 45 degrees.
    const [a, b, tip] = insetPoints([[0, 0], [80, 0], [40, 40]], { top: 3, right: 3, bottom: 3, left: 3 });
    expect(a[1]).toBeCloseTo(3, 6);
    expect(b[1]).toBeCloseTo(3, 6);
    expect(tip[0]).toBeCloseTo(40, 6);
    expect(tip[1]).toBeLessThan(40);
    expect(tip[0] - a[0]).toBeCloseTo(tip[1] - a[1], 6);
    expect(b[0] - tip[0]).toBeCloseTo(tip[1] - b[1], 6);
  });
});

describe('roundPoints', () => {
  it('never takes more than half a side, so short sides cannot cross over', () => {
    const rounded = roundPoints([[0, 0], [100, 0], [100, 4], [0, 4]], 10);
    for (const [x, y] of rounded) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(100);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(4);
    }
    // The corner at the origin leaves the 4-high side at its middle.
    expect(rounded[0]).toEqual([0, 2]);
  });
});

describe('clipPoints and clipPath', () => {
  const box = { x: 7, y: 9, width: 80, height: 50 };

  it('reads percentages of the box, wherever the box is', () => {
    expect(clipPoints('polygon(25% 0, 100% 0, 100% 100%, 0 50%)', box))
      .toEqual([[20, 0], [80, 0], [80, 50], [0, 25]]);
  });

  it('writes percentages back', () => {
    expect(clipPath([[20, 0], [80, 25]], box)).toBe('polygon(25% 0%, 100% 50%)');
  });

  it('rejects anything that is not a polygon', () => {
    expect(() => clipPoints('circle(50%)', box)).toThrow(/polygon/);
  });
});

describe('openingsFor', () => {
  const cap = (x: number, y: number, width = 30) => ({ x, y, width, height: 30 });

  it('joins touching caps into one opening and grows it all round', () => {
    expect(openingsFor([cap(10, 10), cap(42, 10), cap(74, 10, 50)], 4))
      .toEqual([{ x: 6, y: 6, width: 122, height: 38 }]);
  });

  it('leaves case showing between a block of caps and a keypad', () => {
    expect(openingsFor([cap(10, 10), cap(100, 10)], 4)).toHaveLength(2);
  });

  it('bridges a wider gap when asked', () => {
    expect(openingsFor([cap(10, 10), cap(80, 10)], 4, 40))
      .toEqual([{ x: 6, y: 6, width: 108, height: 38 }]);
  });

  it('does not depend on the order the caps come in', () => {
    const caps = [cap(74, 10), cap(10, 50), cap(10, 10), cap(42, 10)];
    expect(openingsFor(caps)).toEqual(openingsFor([...caps].reverse()));
    expect(openingsFor(caps)).toHaveLength(2);
  });
});
