/** The graphics characters on the caps' upper right: a square and what is in it. */

import { For, Show } from 'solid-js';

/** Paths in a 10 by 10 square: `line` is stroked, `fill` filled.
 *  A date's kanji are lettered. */
interface Shape { readonly line?: string; readonly fill?: string; readonly kanji?: string; }

const SHAPES = {
  cross: { line: 'M5 0V10M0 5H10' },
  horizontal: { line: 'M0 5H10' },
  vertical: { line: 'M5 0V10' },
  rising: { line: 'M0 10L10 0' },
  falling: { line: 'M0 0L10 10' },
  diagonals: { line: 'M0 0L10 10M0 10L10 0' },
  spade: { fill: 'M5 1.2C6 3 8.6 4.4 8.6 6.2C8.6 7.8 6.6 8 5.6 7L6.2 8.9H3.8L4.4 7C3.4 8 1.4 7.8 1.4 6.2C1.4 4.4 4 3 5 1.2Z' },
  heart: { fill: 'M5 9C3.4 7 1.2 5.6 1.2 3.6C1.2 1.6 4 1 5 3C6 1 8.8 1.6 8.8 3.6C8.8 5.6 6.6 7 5 9Z' },
  diamond: { fill: 'M5 1.4L8.4 5L5 8.6L1.6 5Z' },
  club: { fill: 'M5 1.2A1.9 1.9 0 0 1 6.4 4.4A1.9 1.9 0 1 1 5.6 7L6.2 8.9H3.8L4.4 7A1.9 1.9 0 1 1 3.6 4.4A1.9 1.9 0 0 1 5 1.2Z' },
  up: { fill: 'M5 1.6L7.8 4.8H6V8.4H4V4.8H2.2Z' },
  left: { fill: 'M1.6 5L4.8 2.2V4H8.4V6H4.8V7.8Z' },
  'tee-right': { line: 'M5 0V10M5 5H10' },
  'tee-down': { line: 'M0 5H10M5 5V10' },
  'tee-up': { line: 'M0 5H10M5 0V5' },
  'tee-left': { line: 'M5 0V10M0 5H5' },
  'box-lower-right': { line: 'M10 5H5V10' },
  'box-lower-left': { line: 'M0 5H5V10' },
  'box-upper-right': { line: 'M5 0V5H10' },
  'box-upper-left': { line: 'M5 0V5H0' },
  'arc-lower-right': { line: 'M10 5A5 5 0 0 0 5 10' },
  'arc-lower-left': { line: 'M0 5A5 5 0 0 1 5 10' },
  'arc-upper-right': { line: 'M5 0A5 5 0 0 0 10 5' },
  'arc-upper-left': { line: 'M5 0A5 5 0 0 1 0 5' },
  'half-lower-right': { fill: 'M10 0V10H0Z' },
  'half-lower-left': { fill: 'M0 0V10H10Z' },
  'half-upper-right': { fill: 'M0 0H10V10Z' },
  'half-upper-left': { fill: 'M0 0H10L0 10Z' },
  'wave-vertical': { fill: 'M2.5 0L3.5 1.25L2.5 2.5L3.5 3.75L2.5 5L3.5 6.25L2.5 7.5L3.5 8.75L2.5 10H7.5L6.5 8.75L7.5 7.5L6.5 6.25L7.5 5L6.5 3.75L7.5 2.5L6.5 1.25L7.5 0Z' },
  'wave-horizontal': { fill: 'M0 2.5L1.25 3.5L2.5 2.5L3.75 3.5L5 2.5L6.25 3.5L7.5 2.5L8.75 3.5L10 2.5V7.5L8.75 6.5L7.5 7.5L6.25 6.5L5 7.5L3.75 6.5L2.5 7.5L1.25 6.5L0 7.5Z' },
  'band-vertical': { fill: 'M2.5 0H7.5V10H2.5Z' },
  'band-horizontal': { fill: 'M0 2.5H10V7.5H0Z' },
  'car-up': { fill: 'M1.4 1.4H3.4V2.2H6.6V1.4H8.6V4.2H6.6V5.8H8.6V8.6H6.6V7.8H3.4V8.6H1.4V5.8H3.4V4.2H1.4Z' },
  'car-side': { fill: 'M1.4 1.4H4.2V3.4H5.8V1.4H8.6V3.4H7.8V6.6H8.6V8.6H5.8V6.6H4.2V8.6H1.4V6.6H2.2V3.4H1.4Z' },
  man: { fill: 'M4 1H6V3H9V4.2H6.2V6L8 9H6.4L5 6.8L3.6 9H2L3.8 6V4.2H1V3H4Z' },
  circle: { line: 'M9 5A4 4 0 1 1 1 5A4 4 0 1 1 9 5Z' },
  disc: { fill: 'M9 5A4 4 0 1 1 1 5A4 4 0 1 1 9 5Z' },
  face: { line: 'M9 5A4 4 0 1 1 1 5A4 4 0 1 1 9 5ZM3.6 3.4V4.6M6.4 3.4V4.6M3.6 6.8H6.4' },
  elephant: { fill: 'M1.4 8.4V4.4Q1.4 2.4 3.4 2.4H7Q8.8 2.4 8.8 4.4V6.6H8V5.2H7.4V8.4H5.8V6.4H4V8.4Z' },
  checks: { fill: 'M5 0H10V5H5ZM0 5H5V10H0Z' },
  'eighth-bottom': { fill: 'M0 8.4H10V10H0Z' },
  'eighth-right': { fill: 'M8.4 0H10V10H8.4Z' },
  'eighth-top': { fill: 'M0 0H10V1.6H0Z' },
  'eighth-left': { fill: 'M0 0H1.6V10H0Z' },
  'quarter-bottom': { fill: 'M0 7H10V10H0Z' },
  'quarter-right': { fill: 'M7 0H10V10H7Z' },
  'quarter-top': { fill: 'M0 0H10V3H0Z' },
  'quarter-left': { fill: 'M0 0H3V10H0Z' },
  'half-bottom': { fill: 'M0 5H10V10H0Z' },
  'half-right': { fill: 'M5 0H10V10H5Z' },
  'half-top': { fill: 'M0 0H10V5H0Z' },
  'half-left': { fill: 'M0 0H5V10H0Z' },
  stipple: { fill: Array.from({ length: 32 }, (_, i) => {
    const y = i >> 2;
    return `M${((i & 3) * 2 + (y & 1)) * 1.25} ${y * 1.25}h1.25v1.25h-1.25Z`;
  }).join('') },
  solid: { fill: 'M0 0H10V10H0Z' },
  divide: { line: 'M2 5H8', fill: 'M4.2 2H5.8V3.6H4.2ZM4.2 6.4H5.8V8H4.2Z' },
  year: { kanji: '年' }, moon: { kanji: '月' }, sun: { kanji: '日' }, fire: { kanji: '火' },
  water: { kanji: '水' }, wood: { kanji: '木' }, metal: { kanji: '金' }, earth: { kanji: '土' },
} as const satisfies Record<string, Shape>;

export type SgGraphic = keyof typeof SHAPES;

export function CapGraphics(props: { names: readonly SgGraphic[] }) {
  return (
    <For each={props.names}>
      {(name, i) => {
        const shape: Shape = SHAPES[name];
        return (
          <svg
            class="sc3000-key__graphic" viewBox="-.6 -.6 11.2 11.2" aria-hidden="true"
            classList={{ 'sc3000-key__graphic--first': props.names.length === 2 && i() === 0 }}
          >
            <path d={shape.fill ?? ''} fill="currentColor" />
            <path d={`M0 0H10V10H0Z${shape.line ?? ''}`} fill="none" stroke="currentColor" stroke-width="1.1" />
            <Show when={shape.kanji}>
              <text x="5" y="8.1" fill="currentColor" font-size="8.4" text-anchor="middle" lang="ja">{shape.kanji}</text>
            </Show>
          </svg>
        );
      }}
    </For>
  );
}
