import { describe, expect, it } from 'vitest';
import { bootDishPath, dishPath } from '@/machines/spectrum/ui/keyboard/dish-shape.ts';

/** The end point of every segment of an absolute M/H/V/A/Q path. */
function points(path: string): [number, number][] {
  let x = 0;
  let y = 0;
  return [...path.matchAll(/([MHVAQ])([^MHVAQZ]*)/g)].map(([, command, body]) => {
    const values = body.trim().split(/\s+/).map(Number);
    if (command === 'H') x = values[0];
    else if (command === 'V') y = values[0];
    else [x, y] = values.slice(-2);
    return [x, y];
  });
}

// Proportions read off photographs of a 128K: on a square cap the dish is a
// circle 0.8 of the cap across, cut off about 0.3 of the way down.
describe('Spectrum 128K dished caps', () => {
  it('is one circle on a square cap, so both arcs share a centre', () => {
    const [start, foot, footEnd, end] = points(dishPath(46));
    expect(foot).toEqual(footEnd);
    expect(foot[0]).toBe(23);
    const radius = 0.4 * 46;
    const centre = [23, foot[1] - radius];
    for (const [x, y] of [start, end]) expect(Math.hypot(x - centre[0], y - centre[1])).toBeCloseTo(radius, 1);
    expect(start[1] / 46).toBeCloseTo(0.3, 2);
  });

  it('only stretches the middle of a wide cap', () => {
    const square = points(dishPath(46));
    const wide = points(dishPath(106));
    expect(wide[0]).toEqual(square[0]);
    expect(wide[1]).toEqual(square[1]);
    expect(wide[3][0]).toBeCloseTo(square[3][0] + 60, 1);
  });

  it('keeps ENTER inside its plate, out of the notch beside the stem', () => {
    const boot = { width: 82, height: 94, footTop: 48, stem: 36 };
    for (const [x, y] of points(bootDishPath(boot))) {
      expect(x).toBeGreaterThan(y < boot.footTop ? boot.stem : 0);
      expect(x).toBeLessThan(boot.width);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(boot.height);
    }
  });
});
