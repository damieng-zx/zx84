/**
 * The Oric's nameplates, traced from photographs: white on black at the top
 * right of the case, the Atmos's with a red bar struck through the O.
 */

import { Show } from 'solid-js';

export function OricPlate(props: { atmos: boolean }) {
  return (
    <Show
      when={props.atmos}
      fallback={
        <svg viewBox="0 0 92 23" role="img" aria-label="ORIC-1">
          <rect width="92" height="23" rx="4" fill="#111113" />
          <text x="46" y="17" text-anchor="middle" fill="#f5f4f0" font-family="Optima, Candara, 'Gill Sans MT', sans-serif" font-size="17" font-weight="700" textLength="68" lengthAdjust="spacingAndGlyphs">ORIC-1</text>
        </svg>
      }
    >
      <svg viewBox="0 0 92 40" role="img" aria-label="ORIC ATMOS 48K">
        <rect x=".7" y=".7" width="90.6" height="38.6" rx="3" fill="#0e0e10" stroke="#e9e8e4" stroke-width="1.2" />
        <g fill="none" stroke="#f6f5f1" stroke-width="5.4">
          <path d="M22 7.5Q30 7.5 29 16.5Q28 25.5 20 25.5Q12 25.5 13 16.5Q14 7.5 22 7.5Z" />
          <path d="M36.5 28V7.5H44Q50 7.5 49.5 12.5Q49 17.5 43 17.5H37M43.5 17.5L48.5 28" />
          <path d="M57.5 5V28" />
          <path d="M80 11Q78.5 7.5 73.5 7.5Q65.5 7.5 65 16.5Q65 25.5 72.5 25.5Q78 25.5 80 21.5" />
        </g>
        <path d="M5 30L35 4.5L38 4.5L13 28.6H84V30.6H5Z" fill="#e8402a" />
        <text x="11" y="37" fill="#f6f5f1" font-family="Helvetica, Arial, sans-serif" font-size="6" font-weight="700" textLength="47" lengthAdjust="spacing">ATMOS</text>
        <text x="67" y="37" fill="#f6f5f1" font-family="Helvetica, Arial, sans-serif" font-size="6" font-weight="700" textLength="15">48K</text>
      </svg>
    </Show>
  );
}
