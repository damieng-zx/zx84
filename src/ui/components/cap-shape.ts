/**
 * Outlines for sculpted keycaps.
 *
 * A sculpted cap is a skirt with a smaller dished face on top of it, set up and
 * to the left because the light comes from there. For a rectangular cap that is
 * only an inset; an L-shaped RETURN or a cursor wedge needs its own outline
 * drawn in from every edge, which is what this file works out.
 */

import type { SceneBox } from './KeyboardScene.tsx';

/** How far the face sits in from each edge of the skirt, in design units. */
export interface CapProfile {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/** `tall` is a full-travel typewriter cap, `low` a flush calculator-style one,
 *  `deep` a tall one on long sloping sides, as the caps of around 1980 were, and
 *  `fronted` one tipped back further to show a front that carries a word. */
export const CAP_PROFILES = {
  tall: { top: 1.5, right: 4.5, bottom: 5.5, left: 3 },
  deep: { top: 1.25, right: 5.5, bottom: 9.5, left: 5 },
  fronted: { top: 1, right: 5, bottom: 12.5, left: 4 },
  low: { top: 1.25, right: 2.5, bottom: 3, left: 2 },
} as const satisfies Record<string, CapProfile>;

export type CapProfileName = keyof typeof CAP_PROFILES;

export type Point = readonly [x: number, y: number];

/** The corners of a percentage `polygon()`, in the design units of its box. */
export function clipPoints(clip: string, box: SceneBox): Point[] {
  const body = /^polygon\((.*)\)$/.exec(clip.trim())?.[1];
  if (!body) throw new Error(`Not a polygon clip: ${clip}`);
  return body.split(',').map((pair) => {
    const [x, y] = pair.trim().split(/\s+/).map(Number.parseFloat);
    return [x / 100 * box.width, y / 100 * box.height] as const;
  });
}

/** Move every edge of a polygon inwards by what the profile gives that side. */
export function insetPoints(points: readonly Point[], profile: CapProfile): Point[] {
  const n = points.length;
  const at = (i: number) => points[(i + n) % n];
  const area = points.reduce((sum, [x, y], i) => sum + x * at(i + 1)[1] - at(i + 1)[0] * y, 0);
  const turn = area > 0 ? 1 : -1;

  // Each edge as its outward normal and distance from the origin, moved in.
  const edges = points.map(([x, y], i) => {
    const [x2, y2] = at(i + 1);
    const length = Math.hypot(x2 - x, y2 - y);
    const nx = turn * (y2 - y) / length;
    const ny = turn * (x - x2) / length;
    const inset = Math.abs(nx) * (nx > 0 ? profile.right : profile.left)
      + Math.abs(ny) * (ny > 0 ? profile.bottom : profile.top);
    return { nx, ny, d: nx * x + ny * y - inset };
  });
  return edges.map((b, i) => {
    const a = edges[(i + n - 1) % n];
    const det = a.nx * b.ny - a.ny * b.nx;
    return [(a.d * b.ny - b.d * a.ny) / det, (a.nx * b.d - b.nx * a.d) / det] as const;
  });
}

/** Round off every corner, by at most half the shorter edge that meets there. */
export function roundPoints(points: readonly Point[], radius: number): Point[] {
  const n = points.length;
  return points.flatMap((p, i) => {
    const towards = (q: Point): Point => {
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const t = Math.min(radius, length / 2) / length;
      return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    };
    const from = towards(points[(i + n - 1) % n]);
    const to = towards(points[(i + 1) % n]);
    return [0, 0.25, 0.5, 0.75, 1].map((t): Point => [
      (1 - t) ** 2 * from[0] + 2 * t * (1 - t) * p[0] + t ** 2 * to[0],
      (1 - t) ** 2 * from[1] + 2 * t * (1 - t) * p[1] + t ** 2 * to[1],
    ]);
  });
}

/** Back to a percentage `polygon()` for the same box. */
export function clipPath(points: readonly Point[], box: SceneBox): string {
  const pct = (value: number, of: number) => `${Number((value / of * 100).toFixed(2))}%`;
  return `polygon(${points.map(([x, y]) => `${pct(x, box.width)} ${pct(y, box.height)}`).join(', ')})`;
}

/**
 * The openings a set of caps sticks up through: one rectangle per unbroken run
 * of caps, `margin` larger all round. The default margin is the gap the caps
 * themselves keep, so the same sliver of well shows everywhere. Neighbouring
 * rows overlap, so together they read as one stepped hole in the case. Caps
 * further apart than `bridge` get separate openings.
 */
export function openingsFor(
  caps: readonly SceneBox[], margin = 2, bridge = 6,
): SceneBox[] {
  const sorted = [...caps].sort((a, b) => a.y - b.y || a.x - b.x);
  const runs: SceneBox[] = [];
  for (const cap of sorted) {
    const i = runs.findIndex((run) => run.y === cap.y && run.height === cap.height
      && cap.x - (run.x + run.width) <= bridge);
    if (i < 0) { runs.push(cap); continue; }
    const run = runs[i];
    runs[i] = { ...run, width: Math.max(run.width, cap.x + cap.width - run.x) };
  }
  return runs.map((run) => ({
    x: run.x - margin,
    y: run.y - margin,
    width: run.width + margin * 2,
    height: run.height + margin * 2,
  }));
}
