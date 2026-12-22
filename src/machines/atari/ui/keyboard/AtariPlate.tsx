/**
 * The nameplates on Atari's cases, traced from photographs: the Fuji on a dark
 * square, ATARI in heavy condensed capitals with rounded shoulders, and the 400's and
 * 800's model number drawn in outline, the noughts true circles.
 */

import { For, Show } from 'solid-js';

/** The Atari "Fuji", in a 24 by 24 box. */
const FUJI = 'M10.4 2h3.2v20h-3.2z M8.6 2h-2.8c0 9-1 15-5.8 20h3.6c4-3.6 5-10 5-20z '
  + 'M15.4 2h2.8c0 9 1 15 5.8 20h-3.6c-4-3.6-5-10-5-20z';

export function FujiLogo(props: { class: string }) {
  return (
    <svg class={props.class} viewBox="0 0 24 24" aria-hidden="true">
      <path d={FUJI} />
    </svg>
  );
}

/** Lettering in the pixels of the photograph it was traced from (Wikimedia
 *  Commons, "Atari 800 closed"), where the plate is 255 tall. */
const TRACE = 34 / 255;

const A = 'M175 465L211 335Q216 318 231 318Q246 318 251 335L283 465H252L245 433H213L206 465Z'
  + 'M230 351L215 409H243Z';
const T = 'M260 318H347V343H319V465H293V343H260Z';
const R = 'M440 465V346Q440 318 468 318H488Q523 318 523 356Q523 393 496 402L523 465H493L468 405V465Z'
  + 'M468 343V383H484Q497 382 497 363Q497 343 484 343Z';
const I = 'M530 318H556V465H530Z';

const circle = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const nought = (cx: number) => circle(cx, 388, 74) + circle(cx, 388, 47);

const FIGURES = {
  400: 'M636 321H681V398H699V433H681V465H650V433H602Q585 433 585 417Q585 412 588 407Z'
    + `M647 354V405H616Z${nought(776)}${nought(934)}`,
  // Two rings run together, the lower one larger.
  800: 'M602.6 371A39 39 0 1 1 669.4 371A52 52 0 1 1 602.6 371Z'
    + `${circle(636, 351, 13)}${circle(637, 411, 25)}${nought(768)}${nought(925)}`,
} as const;

function Lettering(props: { model: '400' | '800'; x: number; line: string }) {
  return (
    <g transform={`translate(${props.x} 0) scale(${TRACE}) translate(-175 -265)`}>
      <g fill="#33322e" fill-rule="evenodd">
        <For each={[A, T, R, I]}>{(d) => <path d={d} />}</For>
        <path d={A} transform="translate(156)" />
      </g>
      <path d={FIGURES[props.model]} fill="none" stroke={props.line} stroke-width="7" stroke-linejoin="round" />
    </g>
  );
}

/** What each plate needs of its scene, in design units. */
export const ATARI_PLATE_WIDTH = { 400: 174, 800: 210 } as const;
export const ATARI_PLATE_HEIGHT = 34;

/** The plate over the 400's or the 800's keys. */
export function AtariPlate(props: { model: '400' | '800' }) {
  return (
    <svg
      viewBox={`0 0 ${ATARI_PLATE_WIDTH[props.model]} ${ATARI_PLATE_HEIGHT}`}
      role="img" aria-label={`ATARI ${props.model}`}
    >
      <Show
        when={props.model === '400'}
        fallback={<>
          <rect x="0" y="3" width="29" height="29" rx="1.8" fill="#38353a" />
          <path d={FUJI} fill="#f4f3ee" transform="translate(3.5 6.2) scale(.92)" />
          <rect x="34" y=".3" width="175.7" height="33.4" rx="1" fill="#b6bba2" stroke="#8d8b78" stroke-width=".6" />
          <Lettering model="800" x={43} line="#8a4a30" />
        </>}
      >
        <rect x=".4" y=".4" width="173.2" height="33.2" rx="2.5" fill="#c3c1bc" stroke="#86847f" stroke-width=".8" />
        <rect x="14" y="7.5" width="19" height="19" rx="2.2" fill="#4a4a47" />
        <path d={FUJI} fill="#f4f3ee" transform="translate(15.9 9.4) scale(.633)" />
        <Lettering model="400" x={48} line="#eba23f" />
      </Show>
    </svg>
  );
}
