/**
 * The name at the right of the strip above the BBC Micro's keys, traced from a
 * close photograph: two lines of slab capitals and the owl, drawn in dots.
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

export function BbcName() {
  return (
    <svg viewBox="0 0 172 40" role="img" aria-label="British Broadcasting Corporation Microcomputer System">
      <g fill="#e4e1d6">
        <text x="2" y="9.4" font-family={SLAB} font-size="7" font-weight="700" textLength="125" lengthAdjust="spacingAndGlyphs">BRITISH BROADCASTING CORPORATION</text>
        <text x="4" y="37" font-family={SLAB} font-size="10.5" font-weight="700" textLength="127" lengthAdjust="spacingAndGlyphs">MICROCOMPUTER SYSTEM</text>
        <For each={DOTS}>{([x, y]) => <circle cx={136 + x * 2.6} cy={4.4 + y * 2.6} r="1.05" />}</For>
      </g>
    </svg>
  );
}
