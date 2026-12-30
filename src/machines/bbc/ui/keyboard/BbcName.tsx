/**
 * The name at the right of the strip above the BBC Micro's keys, traced from a
 * close photograph: two lines of slab capitals and the owl, drawn in dots.
 * 172 units by 40.
 */

import { For } from 'solid-js';

/** The owl on its grid of dots. */
const OWL = [
  'XXX.XXXXX.XXX',
  'XX.X.XXX.X.XX',
  'X.XXX.X.XXX.X',
  'XX.X.X.X.X.XX',
  'XXX...X...XXX',
  'XXXX.XXX.XX.X',
  'XXXXXXX.....X',
  '.XXXXXXX....X',
  '..XXXXXXX...X',
  '....XXXXXX..X',
  '.....XXXXXX.X',
  '......XX.XXXX',
  '..XXXXX.XX.XX',
  '............X',
] as const;

const DOTS = OWL.flatMap((line, y) => [...line].flatMap((dot, x) => (dot === 'X' ? [[x, y] as const] : [])));

const SLAB = "Rockwell, 'Roboto Slab', 'Courier New', serif";

/** The owl alone, 13 dots across and 14 down, with its top left dot at 0, 0. */
export function BbcOwl(props: { pitch: number }) {
  return (
    <For each={DOTS}>
      {([x, y]) => <circle cx={x * props.pitch} cy={y * props.pitch} r={props.pitch * 0.404} />}
    </For>
  );
}

export function BbcNameArt() {
  return (
    <g fill="#e4e1d6">
      <text x="2" y="9.4" font-family={SLAB} font-size="7" font-weight="700" textLength="125" lengthAdjust="spacingAndGlyphs">BRITISH BROADCASTING CORPORATION</text>
      <text x="4" y="37" font-family={SLAB} font-size="10.5" font-weight="700" textLength="127" lengthAdjust="spacingAndGlyphs">MICROCOMPUTER SYSTEM</text>
      <g transform="translate(136 4.4)"><BbcOwl pitch={2.6} /></g>
    </g>
  );
}
