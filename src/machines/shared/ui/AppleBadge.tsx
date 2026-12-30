/**
 * The badges on Apple II and III cases: the striped apple with the wordmark tucked into
 * its bite on a brown plate, the //e's and the ///'s in two plates, and the
 * //c's apple and model mark set straight into the case.
 *
 * The outlines are Apple's own artwork, from the public-domain vectors on
 * Wikimedia Commons ("Apple Computer Logo rainbow", "Apple logo Motter Tektura"),
 * and the sizes and places are measured from photographs of the badges.
 */

import { For, Show, createUniqueId, type ParentProps } from 'solid-js';
import { levelBar } from '@/machines/shared/ui/stroke-lettering.tsx';

/** The apple and its leaf, 89.9 by 104.6; the Apple keys carry it too. */
export const APPLE = 'M64.7 0C59.1 0.4 52.5 4 48.7 8.6C45.2 12.8 42.3 19.1 43.4 25.2C49.6 25.3 55.9 21.7 59.6 17C63 12.6 65.6 6.4 64.7 0Z'
  + 'M66.7 24.5C57.3 24.5 53.3 29 46.8 29C40 29 34.9 24.5 26.7 24.5C18.7 24.5 10.1 29.4 4.7 37.7'
  + 'L4.6 37.8C2.3 41.4 0.8 46.1 0.3 51.2C-0.2 55.3 -0.1 59.9 0.7 64.5C1.4 69.3 2.7 73.8 4.3 77.9'
  + 'C6.3 82.8 8.7 87.3 11.4 91.2C15.7 97.7 21.4 104.5 28.8 104.6C35.6 104.7 37.6 100.2 46.9 100.2'
  + 'C56.1 100.1 57.9 104.6 64.8 104.6C71.8 104.5 77.6 97.6 81.9 91.3L83.1 89.4'
  + 'C85.4 86 87.5 82.1 89.4 77.9L89.9 76.7C83.7 74.4 79.4 69.9 77 64.5'
  + 'C75.1 60.4 74.5 55.7 75.3 51.2C76.1 46.2 78.5 41.5 82.8 37.9C84.1 36.8 85.5 35.8 86.8 35.1'
  + 'C81.4 28.4 73.9 24.5 66.7 24.5Z';

/** The stripes, each with where it starts; the leaf shares the first. */
const STRIPES = [
  ['#5fb347', 0], ['#f8b62b', 33], ['#f0812b', 48.5], ['#d9383a', 62], ['#93398f', 75.5], ['#2f97d4', 89.5],
] as const;

function StripedApple(props: { transform?: string }) {
  const clip = createUniqueId();
  return (
    <g transform={props.transform}>
      <clipPath id={clip}><path d={APPLE} /></clipPath>
      <g clip-path={`url(#${clip})`}>
        <For each={STRIPES}>
          {/* Each runs on under the next, so no seam shows between them. */}
          {([colour, y]) => <rect x="-1" y={y} width="92" height={105 - y} fill={colour} />}
        </For>
      </g>
    </g>
  );
}

/** Motter Tektura as Apple set it, 29.7 to the x-height; `s` is Apple's plainer one. */
const TEKTURA = {
  a: 'M33.15 0v29.73h-10.12v-21.06h-5.59c-3.61 0-6.36 2.46-6.36 6.12c0 3.42 2.79 6.27 6.46 6.27h3.18v8.67h-6.22c-7.71 0-14.5-7.37-14.5-15.03c0-7.52 6.22-14.7 14.41-14.7z',
  p: 'M0 0h19.08c7.71 0 14.17 6.65 14.17 15.13c0 8.19-6.46 14.6-14.36 14.6h-6.46v-8.67h2.89c3.81 0 6.84-2.41 6.84-5.88c0-3.13-2.79-6.51-6.84-6.51h-5.2v29.73h-10.12z',
  l: 'M0-8.67h10.12v38.4h-10.12z',
  e: 'M33.83 29.73h-17.11c-8.67 0-16.72-5.64-16.72-14.99c0-7.61 7.66-14.74 16.77-14.74h17.06v8.67l-6.75 9.88h-11.47l7.13-9.88h-5.2c-3.85 0-6.46 2.51-6.46 5.98c0 3.71 2.89 6.41 6.46 6.41h16.29z',
  c: 'M24.67 8.67h-6.75c-3.85 0-6.84 2.36-6.84 6.12c0 3.61 3.28 6.27 6.84 6.27h6.75v8.67h-10.17c-8.58 0-14.5-6.75-14.5-15.03c0-7.9 6.75-14.7 14.46-14.7h10.21z',
  u: 'M10.12 0v16.38c0 2.31.58 4.68 4.19 4.68h5.54v-21.06h10.12v29.73h-18.07c-6.36 0-11.9-4.96-11.9-11.42v-18.31z',
  s: 'M30 0v8.3h-17.5a1.6 1.6 0 0 0 0 3.2h8a9.1 9.1 0 0 1 0 18.2h-19.5v-8.3h18a1.6 1.6 0 0 0 0-3.3h-8.5a9 9 0 0 1 0-18.1z',
} as const;

type Placed = readonly (readonly [letter: keyof typeof TEKTURA, x: number])[];
const NAME: Placed = [['a', 0], ['p', 35.5], ['p', 70.5], ['l', 105.6], ['e', 117.6]];
const PLUS: Placed = [['p', 0], ['l', 35.5], ['u', 48], ['s', 80.5]];

const Letters = (props: { text: Placed; transform: string }) => (
  <g transform={props.transform}>
    <For each={props.text}>{([letter, x]) => <path d={TEKTURA[letter]} transform={`translate(${x} 0)`} />}</For>
  </g>
);

/** ][ and ][ plus: one brown plate let into the lid, 220 by 66. */
export function Apple2Badge(props: { plus: boolean }) {
  return (
    <svg viewBox="0 0 220 66" role="img" aria-label={props.plus ? 'apple ][ plus' : 'apple ]['}>
      <rect x=".6" y=".6" width="218.8" height="64.8" rx="8" fill="#54483c" stroke="#a89d80" stroke-width="1.2" />
      <StripedApple transform="translate(13 8.2) scale(.508)" />
      <g fill="#d9dde2">
        <Letters text={NAME} transform="translate(55 26) scale(.733)" />
        {/* The brackets back to back, taller than the small letters. */}
        <path
          d="M158.3-6.4H173.4V29.7H158.3V22H163.6V1.6H158.3ZM190.9-6.4H175.3V29.7H190.9V22H185.5V1.6H190.9Z"
          transform="translate(55 26) scale(.733)"
        />
      </g>
      <Show when={props.plus}>
        <g fill="#55a63e"><Letters text={PLUS} transform="translate(152.8 52) skewX(-20) scale(.3)" /></g>
      </Show>
    </svg>
  );
}

/** The slanted bars of //e and //c with their small letter, 29.4 by 20.6. */
const ModelMark = (props: { letter: 'e' | 'c'; colour: string; transform?: string }) => (
  <g fill={props.colour} transform={props.transform}>
    <path d={levelBar(9.6, 0, 3.1, 20.6, 5.9) + levelBar(18.8, 0, 12.3, 20.6, 5.9)} />
    <path d={TEKTURA[props.letter]} transform="translate(19.7 12.1) scale(.286)" />
  </g>
);

/** The name in one plate and the model in another, 188 by 53. */
function TwoPlates(props: ParentProps<{ label: string }>) {
  return (
    <svg viewBox="0 0 188 53" role="img" aria-label={props.label}>
      <g fill="#4b4640" stroke="#a89d86" stroke-width="1">
        <rect x=".5" y=".5" width="131" height="52" rx="4.5" />
        <rect x="136.5" y=".5" width="51" height="52" rx="4.5" />
      </g>
      <StripedApple transform="translate(9.2 6.2) scale(.397)" />
      <g fill="#dcdfe6"><Letters text={NAME} transform="translate(41.3 20.3) scale(.522)" /></g>
      {props.children}
    </svg>
  );
}

export function Apple2eBadge() {
  return (
    <TwoPlates label="apple //e">
      <ModelMark letter="e" colour="#dcdfe6" transform="translate(144.7 13.7)" />
    </TwoPlates>
  );
}

/** The ///, whose Plus has the word in green across the foot of the bars. */
export function Apple3Badge(props: { plus: boolean }) {
  return (
    <TwoPlates label={props.plus ? 'apple /// plus' : 'apple ///'}>
      <path
        d={[0, 8.6, 17.2].map((x) => levelBar(x + 5.6, 0, x, 21, 5.2)).join('')}
        fill="#dcdfe6"
        transform={`translate(${props.plus ? 149 : 148.6} ${props.plus ? 13.4 : 16})`}
      />
      <Show when={props.plus}>
        <g fill="#6cc04f" stroke="#4b4640" stroke-width="5" paint-order="stroke">
          <Letters text={PLUS} transform="translate(156.4 30.4) skewX(-10) scale(.205)" />
        </g>
      </Show>
    </TwoPlates>
  );
}

/** The //c's apple, at the left of its case. */
export function Apple2cApple() {
  return (
    <svg viewBox="0 0 89.9 104.6" role="img" aria-label="apple">
      <StripedApple />
    </svg>
  );
}

/** The //c's model mark, at the right. */
export function Apple2cName() {
  return (
    <svg viewBox="0 0 27 20.6" role="img" aria-label="//c">
      <ModelMark letter="c" colour="#4d4b45" />
    </svg>
  );
}
