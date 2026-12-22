/**
 * Lettering for machine badges, drawn as strokes.
 *
 * The makers' own faces are not fonts anybody has installed, so each badge
 * keeps a small alphabet of centrelines and gives them a weight here.
 */

import { For } from 'solid-js';

export interface Glyph {
  /** Centreline path, in the alphabet's own units, from the letter's left edge. */
  readonly d: string;
  readonly width: number;
}

export type Alphabet = Readonly<Record<string, Glyph>>;

/** Where each letter of `text` starts, and how wide the line is. */
export function layoutStrokes(
  text: string, alphabet: Alphabet, tracking: number, space = 8,
): { readonly letters: readonly { readonly x: number; readonly d: string }[]; readonly width: number } {
  const letters: { x: number; d: string }[] = [];
  let x = 0;
  let width = 0;
  for (const ch of text) {
    if (ch === ' ') { x += space; continue; }
    const glyph = alphabet[ch];
    if (!glyph) throw new Error(`No "${ch}" in this badge's alphabet`);
    letters.push({ x, d: glyph.d });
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
  colour?: string;
}) {
  return (
    <g
      transform={`translate(${props.x} ${props.y}) scale(${props.scale})`}
      fill="none"
      stroke={props.colour ?? 'currentColor'}
      stroke-width={props.weight}
      stroke-linejoin={props.round ? 'round' : 'miter'}
      stroke-linecap={props.round ? 'butt' : 'square'}
    >
      <For each={layoutStrokes(props.text, props.alphabet, props.tracking).letters}>
        {(letter) => <path d={letter.d} transform={`translate(${letter.x} 0)`} />}
      </For>
    </g>
  );
}
