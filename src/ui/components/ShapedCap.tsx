/**
 * The moulding of a keycap that is not a rectangle: an L-shaped RETURN, a
 * cursor wedge. A rectangular cap is shaded with CSS gradients across its box,
 * which would ignore the notch, so here each edge of the outline gets a slope
 * of its own from skirt to face, mitred to its neighbours and shaded by the way
 * it faces. The tones are those of `.sculpted-cap` in styles.css.
 */

import { createUniqueId, For } from 'solid-js';
import {
  CAP_PROFILES, insetPoints, roundPoints, type CapProfileName, type Point,
} from './cap-shape.ts';
import type { SceneBox } from './KeyboardScene.tsx';

/** Percent of white (or, negative, black) in the plastic at the skirt, half way
 *  up the slope, and where it meets the face. */
type Shade = readonly [skirt: number, middle: number, face: number];

const LEFT: Shade = [-34, 10, -8];
const RIGHT: Shade = [-58, -36, -14];
const TOP: Shade = [34, 16, 4];
const BOTTOM: Shade = [-46, -30, -12];
/** The front of a cap tipped back to show it. */
const FRONT: Shade = [-38, -17, 7];

const tone = (name: '--side' | '--cap', amount: number) =>
  `color-mix(in srgb, var(${name}), ${amount < 0 ? 'black' : 'white'} ${Math.abs(amount).toFixed(1)}%)`;

const path = (points: readonly Point[]) =>
  `M${points.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L')}Z`;

export function ShapedCap(props: { box: SceneBox; outline: readonly Point[]; profile: CapProfileName }) {
  const id = createUniqueId();
  const face = () => insetPoints(props.outline, CAP_PROFILES[props.profile]);
  const slopes = () => {
    const outer = props.outline;
    const inner = face();
    const n = outer.length;
    const bottom = props.profile === 'deep' || props.profile === 'fronted' ? FRONT : BOTTOM;
    const area = outer.reduce((sum, [x, y], i) => sum + x * outer[(i + 1) % n][1] - outer[(i + 1) % n][0] * y, 0);
    const turn = area > 0 ? 1 : -1;
    return outer.map((a, i) => {
      const b = outer[(i + 1) % n];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const nx = turn * (b[1] - a[1]) / length;
      const ny = turn * (a[0] - b[0]) / length;
      const depth = (a[0] - inner[i][0]) * nx + (a[1] - inner[i][1]) * ny;
      const across = nx > 0 ? RIGHT : LEFT;
      const along = ny > 0 ? bottom : TOP;
      return {
        d: path([a, b, inner[(i + 1) % n], inner[i]]),
        from: a,
        to: [a[0] - nx * depth, a[1] - ny * depth] as Point,
        shade: across.map((s, k) => s * nx * nx + along[k] * ny * ny),
      };
    });
  };
  return (
    <svg
      class="shaped-cap"
      viewBox={`0 0 ${props.box.width} ${props.box.height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <For each={slopes()}>
          {(slope, i) => (
            <linearGradient
              id={`${id}-${i()}`} gradientUnits="userSpaceOnUse"
              x1={slope.from[0]} y1={slope.from[1]} x2={slope.to[0]} y2={slope.to[1]}
            >
              <For each={slope.shade}>
                {(amount, k) => <stop offset={k() / 2} style={{ 'stop-color': tone('--side', amount) }} />}
              </For>
            </linearGradient>
          )}
        </For>
        <linearGradient id={`${id}-face`} x1="0" y1=".2" x2="1" y2=".8">
          <stop offset="0" style={{ 'stop-color': tone('--cap', 17) }} />
          <stop offset=".5" style={{ 'stop-color': 'var(--cap)' }} />
          <stop offset="1" style={{ 'stop-color': tone('--cap', 10) }} />
        </linearGradient>
      </defs>
      <rect width={props.box.width} height={props.box.height} style={{ fill: tone('--side', -12) }} />
      <For each={slopes()}>
        {(slope, i) => <path d={slope.d} fill={`url(#${id}-${i()})`} stroke={`url(#${id}-${i()})`} stroke-width=".3" />}
      </For>
      {/* The edge of the face catches the light all round but on the right. */}
      <path d={path(roundPoints(face(), 3.5))} style={{ fill: tone('--cap', 34) }} />
      <path
        class="shaped-cap__face"
        d={path(roundPoints(insetPoints(face(), { top: 0.8, right: 0, bottom: 0.6, left: 0.9 }), 3.2))}
        fill={`url(#${id}-face)`}
      />
    </svg>
  );
}
