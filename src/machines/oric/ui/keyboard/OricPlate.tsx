/**
 * The Oric's nameplates, traced from photographs, at the top right of the case.
 * The Atmos's is white on black with a red bar struck through the O and turned
 * under the name; the Oric-1's letters run from red down to blue.
 */

import { createUniqueId, Show } from 'solid-js';
import { levelBar } from '@/machines/shared/ui/stroke-lettering.tsx';

/** Each plate's size in design units: key pitches in the photograph, times 46. */
export const ORIC_PLATE_SIZE = {
  atmos: { width: 85, height: 39 },
  oric1: { width: 108, height: 32 },
} as const;

/** The R's leg, its foot level with the line. */
const R_LEG = levelBar(39.8, 13, 48, 25.9, 5.4);

const GEOMETRIC = "Futura, 'Century Gothic', 'Avenir Next', Helvetica, Arial, sans-serif";

export function OricPlate(props: { atmos: boolean }) {
  const run = createUniqueId();
  return (
    <Show
      when={props.atmos}
      fallback={
        <svg viewBox="0 0 108 32" role="img" aria-label="ORIC-1">
          <linearGradient id={run} x1="0" x2="0" y1="0" y2="1">
            <stop offset=".22" stop-color="#d9534b" />
            <stop offset=".52" stop-color="#2f9488" />
            <stop offset=".8" stop-color="#2f77b4" />
          </linearGradient>
          <rect width="108" height="32" rx="4" fill="#141416" />
          <text x="15" y="24" fill={`url(#${run})`} font-family="'Friz Quadrata', Optima, Candara, 'Gill Sans MT', sans-serif" font-size="25" font-weight="700" textLength="78" lengthAdjust="spacingAndGlyphs">ORIC-1</text>
        </svg>
      }
    >
      <svg viewBox="0 0 85 39" role="img" aria-label="ORIC ATMOS 48K">
        <rect x=".5" y=".5" width="84" height="38" rx="3" fill="#0e0e12" stroke="#cfcfca" stroke-width=".9" />
        <g fill="none" stroke="#f8f7f4" stroke-width="5.4">
          <ellipse cx="20.2" cy="14.3" rx="10" ry="8.9" />
          <path d="M35.8 25.9V5.6H40.4Q45.4 5.6 45.4 10.1Q45.4 14.6 40.4 14.6H36" />
          <path d="M53.4 2.8V25.9" />
          <path d="M76 9.6A9.3 8.9 0 1 0 76 19" />
        </g>
        <path d={R_LEG} fill="#f8f7f4" />
        <path d="M25.3 3.1H31.2L14.1 25.9H80.4V29.9H3.9Z" fill="#f04a1e" />
        <g fill="#f8f7f4" font-family={GEOMETRIC} font-size="7" font-weight="700" text-anchor="middle">
          <text x="10.8" y="36.4">A</text><text x="21.6" y="36.4">T</text><text x="33" y="36.4">M</text>
          <text x="45.3" y="36.4">O</text><text x="56.4" y="36.4">S</text>
          <text x="72.4" y="36.4" textLength="12.4" lengthAdjust="spacingAndGlyphs">48K</text>
        </g>
      </svg>
    </Show>
  );
}
