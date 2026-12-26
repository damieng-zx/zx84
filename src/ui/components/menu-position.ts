/** Gap kept between a menu and the edge of the window, in CSS pixels. */
const EDGE = 8;

/**
 * How far to move a menu up so that its bottom edge is inside the window. 0 when it
 * already fits. One taller than the window keeps its top edge in view.
 */
export function shiftIntoView(top: number, bottom: number, viewportHeight: number): number {
  const over = bottom - (viewportHeight - EDGE);
  return Math.max(0, Math.min(over, top - EDGE));
}
