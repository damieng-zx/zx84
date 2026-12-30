/**
 * The lettering on the TI-99/4A's case. The machine's name and the mark of Texas
 * are the public-domain drawings on Wikimedia Commons ("TI-994A logo.svg" and
 * "TexasInstruments-Logo.svg"), sized from photographs in key pitches.
 */

import { For } from 'solid-js';
import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';
import { TI99_STRIP } from './layout.ts';

const INK = '#17181a';

const NAME = 'M18.9 7.9c.1.5.6.8 1.1.8 1 0 1.4-.9 1.4-2.2-.7.5-1.3.7-2.2.7-2.1 0-3.1-1.7-3.1-3.1 0-2.3 1.6-3.4 3.7-3.4 2.7 0 4.3 1.5 4.3 4.9 0 2.9-1.5 4.9-4 4.9-1.7 0-3.4-.6-3.8-2.5zM21.3 4c0-.7-.6-1.2-1.2-1.2-.8 0-1.2.5-1.2 1.3 0 .8.5 1.3 1.2 1.3.9-.1 1.2-.7 1.2-1.4z'
  + 'M27.2 7.9c.1.5.6.8 1.1.8 1 0 1.4-.9 1.4-2.2-.7.5-1.2.7-2.1.7-2.1 0-3.1-1.7-3.1-3.1 0-2.3 1.6-3.4 3.7-3.4 2.7 0 4.3 1.5 4.3 4.9 0 2.9-1.5 4.9-4 4.9-1.7 0-3.4-.6-3.8-2.5zM29.6 4c0-.7-.6-1.2-1.2-1.2-.8 0-1.2.5-1.2 1.3 0 .8.5 1.3 1.2 1.3.9-.1 1.2-.7 1.2-1.4z'
  + 'M.7.7h8.2v2.5H6.2v7.1H3.3V3.2H.7zM9.4 10.4V.7h3.1v9.7zM13.1 6.4V4.1h2.3v2.3zM37 .7h-.8L32 10.4h.9z';
const NAME_OUTLINED = 'M35.9 6.1 40.1 1h2.5v5.2h1.1v2h-1.1v1.9H40V8.3h-4.1zM37.9 6.2H40V3.4z'
  + 'M44.2 10.2 47.4 1h3l3.2 9.2h-2.9L50.4 9h-2.9l-.3 1.2zM48.9 3.7 48 7h1.9z';

const TEXAS = 'M118.8 29.3c12 0 26.2 1.2 30.5 3.4v15.2c0 15.3 8.8 17.5 8.8 17.5v14.1c0 9.8-2.2 16.4-2.2 16.4-4.4 1.1-15.3 4.3-27.3 13.1-8.7 6.6-16.4 16.4-16.4 26.2 0 6.5 1.1 10.9 3.4 15.2 0 0-4.5 2.2-12.1 2.2-9.7-1.1-20.6-8.8-27.2-20.7-8.7-15.2-13.1-33.8-22.9-33.8s-9.8 9.8-17.5 9.8c-8.7 0-14.1-14.1-16.3-20.7C14.1 77.4 1.1 74.1 0 58.8h41.5V0h39.1v25c1.2 1.1 4.5 2.2 8.8 3.3l-4.3 19.6h-12l-4.5 17.5h12l-4.3 21.8c0 3.2-1.1 10.9 0 14.1 2.1 8.8 7.6 12 15.2 12 10.9 0 20.7-5.4 20.7-5.4l4.4-14.1h-7.6c-2.2 0-4.3 0-3.3-5.5l5.4-22.9h12l4.4-17.5h-12z'
  + 'M94.8 35.9h15.2L98.1 92.7H82.9zM105.7 15.2c4.3 0 8.8 3.2 8.8 8.7 0 4.3-4.5 7.7-8.8 7.7-4.4 0-8.7-3.4-8.7-7.7 0-5.5 4.3-8.7 8.7-8.7z';

/** Where each is, in design units from the corner of the case. */
export const TEXAS_BOX: SceneBox = { x: 31.5, y: 12.5, width: 20, height: 19.3 };
export const MAKER_BOX: SceneBox = { x: 59, y: 15.5, width: 154, height: 13 };
export const NAME_BOX: SceneBox = { x: 401.4, y: 7, width: 81.7, height: 16.7 };
export const COMPUTER_BOX: SceneBox = { x: 405.5, y: 26, width: 47, height: 11 };

export const TexasMark = () => (
  <svg viewBox="0 0 158.1 152.6"><path d={TEXAS} fill={INK} /></svg>
);

/** Capitals and small capitals, wide, with fine serifs. */
export const MakerName = () => (
  <svg viewBox="0 0 154 13">
    <text x="0" y="10.6" fill={INK} font-family="'Copperplate Gothic Light', Copperplate, 'Engravers MT', Georgia, serif" font-size="11.6" textLength="154" lengthAdjust="spacingAndGlyphs">
      T<tspan font-size="9.2">EXAS </tspan>I<tspan font-size="9.2">NSTRUMENTS</tspan>
    </text>
  </svg>
);

export const MachineName = () => (
  <svg viewBox="0 0 54.8 11.2" role="img" aria-label="TI-99/4A">
    <path d={NAME} fill={INK} />
    <path d={NAME_OUTLINED} fill="none" stroke={INK} stroke-width=".42" />
  </svg>
);

export const ComputerWord = () => (
  <svg viewBox="0 0 47 11">
    <text x="0" y="7.4" fill={INK} font-family="Microgramma, 'Eurostile Extended', Verdana, Helvetica, sans-serif" font-size="8.4" textLength="47" lengthAdjust="spacingAndGlyphs">computer</text>
  </svg>
);

/** The strip of card that slides in above the keys, 470 by 23. */
export function OverlayStrip() {
  const cell = 40;
  return (
    <svg viewBox="0 0 470 23">
      <rect width="470" height="23" fill="#dedfdd" />
      <path
        d={`M0 11.2H${11 * cell}${Array.from({ length: 11 }, (_, i) => `M${(i + 1) * cell} 0V23`).join('')}`}
        fill="none" stroke="#3a3b3c" stroke-width=".7"
      />
      <For each={TI99_STRIP}>
        {(name, i) => (
          <text x={(i() + 0.5) * cell} y="19.6" text-anchor="middle" fill="#242526" font-family="Futura, 'Century Gothic', 'Avant Garde', Helvetica, sans-serif" font-size="7.4">{name}</text>
        )}
      </For>
      <circle cx="446" cy="5.8" r="3.9" fill="#e0392b" />
      <circle cx="446" cy="17" r="3.9" fill="#bfc8cd" />
    </svg>
  );
}
