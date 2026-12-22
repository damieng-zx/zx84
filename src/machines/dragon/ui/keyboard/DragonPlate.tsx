/**
 * The Dragon's nameplate, traced from photographs: the 32's rainbow name on
 * black, and the 64's six coloured letters on slate blue, both beside the
 * winged dragon in red.
 */

import { createUniqueId, For, Show } from 'solid-js';

const SANS = "'Arial Black', Helvetica, Arial, sans-serif";

/** The dragon: head to the left, wing swept up and back, tail curling right. */
const DRAGON = 'M0 7L6 2.5L13 4L16 12L22 13Q22 5 28 .5H43Q36 3 35 7H43Q36 9 35 13'
  + 'L46 13.5L40 17L46 21H34L31 18H20L16 22H8L13 18Q9 15 8.5 9.5L3 10Z';

/** The 64's letters, each its own colour. */
const LETTERS = [
  ['D', '#e23b2d'], ['R', '#e23b2d'], ['A', '#ef7b23'], ['G', '#f3cf2c'], ['O', '#3aa655'], ['N', '#3a8fd6'],
] as const;

export function DragonPlate(props: { is64: boolean }) {
  const rainbow = createUniqueId();
  return (
    <Show
      when={props.is64}
      fallback={
        <svg viewBox="0 0 230 34" role="img" aria-label="DRAGON 32">
          <defs>
            <linearGradient id={rainbow}>
              <stop offset="0" stop-color="#e5322a" /><stop offset=".2" stop-color="#e8622a" />
              <stop offset=".4" stop-color="#f1c62c" /><stop offset=".62" stop-color="#38a94c" />
              <stop offset=".85" stop-color="#2f7fd3" /><stop offset="1" stop-color="#2c55b8" />
            </linearGradient>
          </defs>
          <rect width="230" height="34" rx="1" fill="#141416" />
          <path d={DRAGON} transform="translate(17 6)" fill="none" stroke="#e23a2e" stroke-width="1.7" stroke-linejoin="round" />
          <text x="86" y="23" fill={`url(#${rainbow})`} font-family={SANS} font-size="19" font-weight="900" textLength="98" lengthAdjust="spacingAndGlyphs">DRAGON</text>
          <text x="187" y="23" fill="#f7f6f2" font-family={SANS} font-size="18" font-weight="900" textLength="28" lengthAdjust="spacingAndGlyphs">32</text>
          <text x="153" y="29.8" fill="#dcdbd6" font-family="Helvetica, Arial, sans-serif" font-size="4.6" font-weight="700" textLength="23">DATA LTD.</text>
        </svg>
      }
    >
      <svg viewBox="0 0 230 30" role="img" aria-label="DRAGON 64">
        <rect x=".4" y=".4" width="229.2" height="29.2" rx="1.5" fill="#46536d" stroke="#2f394c" stroke-width=".8" />
        <path d={DRAGON} transform="translate(35 6) scale(.68)" fill="#e23b2d" />
        <For each={LETTERS}>
          {([letter, colour], i) => (
            <text x={66 + i() * 16.2} y="21.4" fill={colour} font-family={SANS} font-size="17.5" font-weight="900" textLength="15.6" lengthAdjust="spacingAndGlyphs">{letter}</text>
          )}
        </For>
        <text x="169" y="21.4" fill="#f7f6f2" font-family={SANS} font-size="17.5" font-weight="900" textLength="28" lengthAdjust="spacingAndGlyphs">64</text>
      </svg>
    </Show>
  );
}
