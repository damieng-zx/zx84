/**
 * The panel's lettering: round, lower case and one stroke thick, drawn after the
 * photograph named in SwitchPane.tsx. Only the letters on the panel are here.
 *
 * A glyph is its centre line in units where the small letters are 10 high, from
 * y = 0 down to the baseline at 10.
 */

import { For } from 'solid-js';

/** The round part most letters are made from. */
const BOWL = 'M7 5a3.5 5 0 1 0-7 0a3.5 5 0 1 0 7 0';

const GLYPHS: Readonly<Record<string, { readonly width: number; readonly path: string }>> = {
  a: { width: 7, path: `${BOWL}M7 0V10` },
  b: { width: 7, path: `${BOWL}M0-4.5V10` },
  c: { width: 5.9, path: 'M5.9 1.4A3.5 5 0 1 0 5.9 8.6' },
  d: { width: 7, path: `${BOWL}M7-4.5V10` },
  e: { width: 7, path: 'M0 5H7A3.5 5 0 1 0 5.9 8.6' },
  f: { width: 3.9, path: 'M3.9-4.5H3.5A2.3 3 0 0 0 1.2-1.5V10M0 0H3.6' },
  g: { width: 7, path: `${BOWL}M7 0V10.4A3.5 3.8 0 0 1 0.6 12.4` },
  h: { width: 6.2, path: 'M0-4.5V10M0 4A3.1 4 0 0 1 6.2 4V10' },
  i: { width: 0, path: 'M0 0V10M0-4V-3.9' },
  l: { width: 0, path: 'M0-4.5V10' },
  m: { width: 10.1, path: 'M0 10V3.3A2.5 3.3 0 0 1 5.1 3.3V10M5.1 3.3A2.5 3.3 0 0 1 10.1 3.3V10' },
  n: { width: 6.2, path: 'M0 10V4A3.1 4 0 0 1 6.2 4V10' },
  o: { width: 7, path: BOWL },
  p: { width: 7, path: `${BOWL}M0 0V14.2` },
  r: { width: 3.4, path: 'M0 10V4.4A3.4 4.4 0 0 1 3.4 0' },
  s: { width: 5, path: 'M4.7 1.3C3.8-0.5 0.5-0.4 0.5 2.5C0.5 5.6 5 4.2 5 7.4C5 10.6 1 10.5 0 8.4' },
  t: { width: 3.9, path: 'M1.4-4.5V10M0 0H3.9' },
  u: { width: 6.2, path: 'M0 0V6A3.1 4 0 0 0 6.2 6V0M6.2 0V10' },
  v: { width: 6.2, path: 'M0 0L3.1 10L6.2 0' },
  w: { width: 10.1, path: 'M0 0V6.7A2.5 3.3 0 0 0 5.1 6.7V0M5.1 6.7A2.5 3.3 0 0 0 10.1 6.7V0' },
  y: { width: 6.2, path: 'M0 0L3.3 9.6M6.2 0L1.9 14.2' },
  '\u00B7': { width: 0, path: 'M0 5V5.1' },
  ' ': { width: 2, path: '' },
};
/** Between one letter's centre line and the next's. */
const GAP = 3.7;

interface LetteringProps {
  readonly text: string;
  /** The word's middle, or its left end, and its baseline. */
  readonly x: number;
  readonly y: number;
  readonly anchor?: 'middle' | 'start';
  /** The height of a small letter. */
  readonly size: number;
  /** The stroke's thickness, of a letter 10 high. */
  readonly weight?: number;
}

/** One line of the lettering, inside an SVG. It takes the text colour. */
export function Lettering(props: LetteringProps) {
  const placed = () => {
    let at = 0;
    const letters = [...props.text].map((letter) => {
      const { width, path } = GLYPHS[letter];
      const x = at;
      at += width + GAP;
      return { x, path };
    });
    return { letters, width: at - GAP };
  };
  const scale = () => props.size / 10;
  const left = () => props.x - (props.anchor === 'start' ? 0 : (placed().width * scale()) / 2);
  return (
    <g
      transform={`translate(${left()} ${props.y - props.size}) scale(${scale()})`}
      fill="none" stroke="currentColor" stroke-width={props.weight ?? 2.1} stroke-linecap="round" stroke-linejoin="round"
    >
      <For each={placed().letters}>{({ x, path }) => <path d={path} transform={`translate(${x} 0)`} />}</For>
    </g>
  );
}
