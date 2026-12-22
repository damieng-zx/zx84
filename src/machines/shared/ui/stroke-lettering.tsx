/**
 * Lettering for machine badges, drawn as strokes.
 *
 * The makers' own faces are not fonts anybody has installed, so each badge
 * keeps a small alphabet of centrelines and gives them a weight here.
 *
 * A stroke ends square to its own direction, which is wrong for a slanted one:
 * the arms of an X, the feet of an A and the leg of an R or a K are cut level,
 * along the top and bottom of the line. So a letter's free ends run past the
 * line and `level` trims them, or `levelBar` draws the one bar as a shape.
 */

import { createUniqueId, For, Show } from 'solid-js';

export interface Glyph {
  /** Centreline path, in the alphabet's own units, from the letter's left edge. */
  readonly d: string;
  readonly width: number;
  /** Stands above and below the line on purpose, so `level` leaves it alone. */
  readonly tall?: boolean;
}

/**
 * A straight bar from one point to another as a filled shape with level ends,
 * `weight` thick across. The points are the middles of its two ends.
 */
export function levelBar(x1: number, y1: number, x2: number, y2: number, weight: number): string {
  const half = weight * Math.hypot(x2 - x1, y2 - y1) / Math.abs(y2 - y1) / 2;
  return `M${x1 - half} ${y1}H${x1 + half}L${x2 + half} ${y2}H${x2 - half}Z`;
}

export type Alphabet = Readonly<Record<string, Glyph>>;

/** Where each letter of `text` starts, and how wide the line is. */
export function layoutStrokes(
  text: string, alphabet: Alphabet, tracking: number, space = 8,
): { readonly letters: readonly { readonly x: number; readonly d: string; readonly tall?: boolean }[]; readonly width: number } {
  const letters: { x: number; d: string; tall?: boolean }[] = [];
  let x = 0;
  let width = 0;
  for (const ch of text) {
    if (ch === ' ') { x += space; continue; }
    const glyph = alphabet[ch];
    if (!glyph) throw new Error(`No "${ch}" in this badge's alphabet`);
    letters.push({ x, d: glyph.d, tall: glyph.tall });
    width = x + glyph.width;
    x = width + tracking;
  }
  return { letters, width };
}

/** A line of stroked lettering inside an SVG, in the current colour. */
export function StrokeText(props: {
  text: string;
  alphabet: Alphabet;
  x: number;
  y: number;
  scale: number;
  weight: number;
  tracking: number;
  /** Rounded corners where strokes meet; square otherwise. */
  round?: boolean;
  /** The centre lines of the tops and the bottoms: trims every free end level
   *  with the outside of the strokes that run along them. */
  level?: readonly [top: number, bottom: number];
  colour?: string;
}) {
  const clip = createUniqueId();
  const line = () => layoutStrokes(props.text, props.alphabet, props.tracking);
  return (
    <g
      transform={`translate(${props.x} ${props.y}) scale(${props.scale})`}
      fill="none"
      stroke={props.colour ?? 'currentColor'}
      stroke-width={props.weight}
      stroke-linejoin={props.round ? 'round' : 'miter'}
      stroke-linecap={props.round ? 'butt' : 'square'}
    >
      <Show when={props.level}>
        {(level) => (
          <clipPath id={clip}>
            <rect
              x={-20} width={line().width + 40}
              y={level()[0] - props.weight / 2} height={level()[1] - level()[0] + props.weight}
            />
          </clipPath>
        )}
      </Show>
      <For each={line().letters}>
        {(letter) => (
          // The trim is on a group of its own, so the letter's shift does not move it.
          <g clip-path={props.level && !letter.tall ? `url(#${clip})` : undefined}>
            <path d={letter.d} transform={`translate(${letter.x} 0)`} />
          </g>
        )}
      </For>
    </g>
  );
}
