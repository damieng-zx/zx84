/** tube-bend.ts — the picture behind a point of the curved glass. */

import { describe, it, expect } from 'vitest';
import { TUBE_CYLINDRICAL, TUBE_SPHERICAL } from '@/display/look.ts';
import { FRAG_TUBE } from '@/display/shaders/tube.ts';
import { bendPoint } from '@/display/tube-bend.ts';

describe('bendPoint', () => {
  it('changes nothing on flat glass', () => {
    const p = bendPoint(0.9, 0.2, 0, TUBE_SPHERICAL);
    expect(p.x).toBeCloseTo(0.9, 12);
    expect(p.y).toBeCloseTo(0.2, 12);
  });

  it('keeps the middle of each edge in place and puts the corners off the picture', () => {
    expect(bendPoint(0.5, 0, 1, TUBE_SPHERICAL)).toEqual({ x: 0.5, y: 0 });
    expect(bendPoint(1, 0.5, 1, TUBE_SPHERICAL)).toEqual({ x: 1, y: 0.5 });
    const corner = bendPoint(1, 1, 1, TUBE_SPHERICAL);
    expect(corner.x).toBeCloseTo(1.022, 6);    // half of 1 + 0.055 x 0.8, and a half
    expect(corner.y).toBeCloseTo(1.0275, 6);   // half of 1 + 0.055, and a half
  });

  it('bows only the top and bottom of a cylinder', () => {
    const corner = bendPoint(1, 0, 1, TUBE_CYLINDRICAL);
    expect(corner.x).toBe(1);
    expect(corner.y).toBeCloseTo(-0.055, 6);
  });

  it('has the same figures as the shader', () => {
    // The shader cannot run here, so hold on to the lines this one copies.
    expect(FRAG_TUBE).toContain('c.y *= 1.0 + u_curvature * 0.11 * c.x * c.x;');
    expect(FRAG_TUBE).toContain('float k = u_curvature * 0.055;');
    expect(FRAG_TUBE).toContain('c *= 1.0 + k * vec2(c.y * c.y * 0.8, c.x * c.x);');
  });
});
