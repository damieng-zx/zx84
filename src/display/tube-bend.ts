/**
 * Where on the flat picture a point of the curved glass shows: `bend()` in
 * shaders/tube.ts, for whoever has to turn a place on the canvas into a place in
 * the picture (a light gun). Keep the two the same.
 */

import { TUBE_CYLINDRICAL } from '@/display/look.ts';

/** `x` and `y` run 0 to 1 across the canvas. A corner of the canvas can lie
 *  outside the picture, below 0 or above 1. */
export function bendPoint(x: number, y: number, curvature: number, tubeShape: number): { x: number; y: number } {
  const cx = x * 2 - 1;
  const cy = y * 2 - 1;
  const cylinder = tubeShape === TUBE_CYLINDRICAL;
  const bx = cylinder ? cx : cx * (1 + curvature * 0.055 * cy * cy * 0.8);
  const by = cy * (1 + curvature * (cylinder ? 0.11 : 0.055) * cx * cx);
  return { x: bx * 0.5 + 0.5, y: by * 0.5 + 0.5 };
}
