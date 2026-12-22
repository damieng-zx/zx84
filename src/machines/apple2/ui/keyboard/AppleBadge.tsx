/**
 * The badges on Apple II cases, traced from photographs: the striped apple
 * with the rounded wordmark on a brown plate, the //e's in two plates, and the
 * //c's apple and model mark set straight into the case.
 */

import { createUniqueId, For, Show } from 'solid-js';
import { StrokeText, type Alphabet } from '@/machines/shared/ui/stroke-lettering.tsx';

const STRIPES = ['#5fb347', '#f8b62b', '#f0812b', '#d9383a', '#93398f', '#2f97d4'] as const;

/** The striped apple in a 20 by 24 box. */
function StripedApple(props: { transform: string }) {
  const clip = createUniqueId();
  return (
    <g transform={props.transform}>
      <clipPath id={clip}>
        <path d="M10 7.2C8.3 5.9 5.4 5.7 3.7 7.6 1.6 10 2 14.8 4.3 18.6c1.3 2.1 2.7 3.6 4.3 3.2.8-.2 1.1-.6 1.4-.6s.6.4 1.4.6c1.6.4 3-1.1 4.3-3.2.9-1.4 1.5-2.7 1.8-3.8-1.9-.9-3-2.6-3-4.6 0-1.6.8-3 2-3.8-1.6-1.9-4.6-1.6-6.5-.2z" />
        <path d="M10 6.2c0-2.2 1.6-4.4 4-5 .2 2.4-1.6 4.6-4 5z" />
      </clipPath>
      <g clip-path={`url(#${clip})`}>
        <For each={STRIPES}>
          {(colour, i) => <rect x="0" y={i() === 0 ? 0 : 5.6 + i() * 2.75} width="20" height={i() === 0 ? 8.5 : 3} fill={colour} />}
        </For>
      </g>
    </g>
  );
}

/** Rounded lower case with flat tops, 11 units to the x-height. */
const APPLE: Alphabet = {
  a: { d: 'M1 0H7.5Q11 0 11 3.5V11M11 11H4Q0 11 0 8Q0 5 4 5H10', width: 11 },
  p: { d: 'M0 16V3.5Q0 0 3.5 0H7.5Q11 0 11 3.5V7.5Q11 11 7.5 11H3', width: 11 },
  l: { d: 'M0 -5V11', width: 0 },
  e: { d: 'M10.5 11H3.5Q0 11 0 7.5V3.5Q0 0 3.5 0H7.5Q11 0 11 3V5.5H4', width: 11 },
};

const Wordmark = (props: { x: number; y: number }) => (
  <StrokeText text="apple" alphabet={APPLE} x={props.x} y={props.y} scale={1} weight={3.4} tracking={5} round colour="#f3f2ee" />
);

/** ][ and ][ plus: one brown plate, 150 by 30. */
export function Apple2Badge(props: { plus: boolean }) {
  return (
    <svg viewBox="0 0 150 30" role="img" aria-label={props.plus ? 'apple ][ plus' : 'apple ]['}>
      <rect x=".5" y=".5" width="149" height="29" rx="3.5" fill="#54483c" stroke="#a89d80" stroke-width="1" />
      <StripedApple transform="translate(6 2) scale(1.04)" />
      <Wordmark x={32} y={9} />
      <path d="M109 4.5H116.4V21.5H109M127.5 4.5H120.1V21.5H127.5" fill="none" stroke="#f3f2ee" stroke-width="3" />
      <Show when={props.plus}>
        <text x="120" y="28" fill="#6cc04a" font-family="Helvetica, Arial, sans-serif" font-size="8.5" font-style="italic" font-weight="700" textLength="20">plus</text>
      </Show>
    </svg>
  );
}

/** The slanted bars of //e and //c, with their small letter. */
function Slashes(props: { letter: 'e' | 'c'; colour: string }) {
  return (
    <g fill="none" stroke={props.colour} stroke-width="3.8">
      <path d="M3 17L7 1M11 17L15 1" />
      <path
        d={props.letter === 'e' ? 'M27.5 17H21.5Q19 17 19 14.5V12Q19 9.6 21.5 9.6H25Q27.4 9.6 27.4 12V13.4H22' : 'M27.5 17H21.5Q19 17 19 14.5V12Q19 9.6 21.5 9.6H27.5'}
        stroke-width="2.3" stroke-linejoin="round"
      />
    </g>
  );
}

/** The //e: the name in one plate and the model in another, 172 by 30. */
export function Apple2eBadge() {
  return (
    <svg viewBox="0 0 172 30" role="img" aria-label="apple //e">
      <rect x=".5" y=".5" width="115" height="29" rx="3" fill="#443c32" stroke="#a89d86" stroke-width="1" />
      <StripedApple transform="translate(8 2) scale(1.04)" />
      <Wordmark x={34} y={9} />
      <rect x="121.5" y=".5" width="50" height="29" rx="3" fill="#443c32" stroke="#a89d86" stroke-width="1" />
      <g transform="translate(131 6)"><Slashes letter="e" colour="#f3f2ee" /></g>
    </svg>
  );
}

/** The //c's apple, at the left of its case. */
export function Apple2cApple() {
  return (
    <svg viewBox="0 0 20 24" role="img" aria-label="apple">
      <StripedApple transform="" />
    </svg>
  );
}

/** The //c's model mark, at the right. */
export function Apple2cName() {
  return (
    <svg viewBox="0 0 30 18" role="img" aria-label="//c">
      <Slashes letter="c" colour="#77736a" />
    </svg>
  );
}
