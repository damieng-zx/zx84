/**
 * The badges on Commodore's cases: the C= logo and the wide rounded
 * `commodore`, then each machine's own stripes and model name. Traced from
 * photographs of the machines, in keyboard design units.
 */

import { For, Match, Switch } from 'solid-js';
import { StrokeText, type Alphabet } from '../stroke-lettering.tsx';

/** The C= logo: a "C" of two arcs with the two-part flag. */
const LOGO = 'M572 17A245 245 0 1 0 572 491L572 361.4A124 124 0 1 1 572 146.6Z'
  + 'M572 151H766L675 242H572ZM572 264H675L766 355H572Z';

export function CommodoreLogo(props: { class?: string }) {
  return (
    <svg class={props.class} viewBox="262 0 508 510" aria-hidden="true">
      <path fill="currentColor" d={LOGO} />
    </svg>
  );
}

const ROUND = 'M3 0H9Q12 0 12 3V5Q12 8 9 8H3Q0 8 0 5V3Q0 0 3 0Z';

/** Lower case on an 8-unit x-height; figures rise 3 above it. */
const WIDE: Alphabet = {
  c: { d: 'M12 0H3Q0 0 0 3V5Q0 8 3 8H12', width: 12 },
  o: { d: ROUND, width: 12 },
  m: { d: 'M0 9V3Q0 0 3 0H6Q8.5 0 8.5 2.6V9M8.5 2.6Q8.5 0 11 0H14Q17 0 17 3V9', width: 17 },
  d: { d: `${ROUND}M12 -4V9`, width: 12 },
  r: { d: 'M0 9V3Q0 0 3 0H8', width: 8 },
  e: { d: 'M12 8H3Q0 8 0 5V3Q0 0 3 0H9Q12 0 12 3V4.2H0', width: 12 },
  0: { d: 'M3 -3H9Q12 -3 12 0V5Q12 8 9 8H3Q0 8 0 5V0Q0 -3 3 -3Z', width: 12 },
  1: { d: 'M0 -2.4H4.6V9', width: 4.6 },
  2: { d: 'M0 -.6Q0 -3 3 -3H9Q12 -3 12 -.4Q12 2 9 2.2L3 2.8Q0 3 0 5.4V8H12.6', width: 12 },
  4: { d: 'M9 9V-3L0 5H13', width: 13 },
  6: { d: 'M11.4 -3H3Q0 -3 0 0V5Q0 8 3 8H9Q12 8 12 5.2Q12 2 9 2H0', width: 12 },
  8: { d: 'M3 -3H9Q11.6 -3 11.6 -.4Q11.6 2.2 9 2.2H3Q.4 2.2 .4 -.4Q.4 -3 3 -3Z'
    + 'M3 2.2H9Q12 2.2 12 5.1Q12 8 9 8H3Q0 8 0 5.1Q0 2.2 3 2.2Z', width: 12 },
};

/** The logo and maker's name, the same on every badge but for the colour. */
function Maker(props: { colour: string }) {
  return (
    <>
      <path fill={props.colour} d={LOGO} transform="translate(8 3.4) scale(.0221) translate(-262 0)" />
      <StrokeText text="commodore" alphabet={WIDE} x={27} y={6} scale={0.74} weight={2.9} tracking={4.6} round colour={props.colour} />
    </>
  );
}

const STRIPES = ['#c8372d', '#e08a35', '#ecd04a', '#5aa155', '#4a8fc6'];

/** The 16's and the Plus/4's row of coloured bars, blue round to red. */
const BARS = [
  '#2f7fd0', '#2f7fd0', '#2f86c8', '#2a9a8a', '#2f9d54', '#3fa348', '#6ab043',
  '#b9c83c', '#e6d73a', '#f0d835', '#f1cd33', '#f0ba31', '#ec9a2f', '#e87b2d',
  '#e35c2c', '#dd3f2b', '#d8322b', '#d02a2a',
];

function Bars(props: { x: number }) {
  return (
    <For each={BARS}>
      {(colour, i) => <rect x={props.x + i() * 3} y="4" width="2.2" height="10" fill={colour} />}
    </For>
  );
}

export type CbmBadgeModel = 'c64' | 'vic20' | 'c16' | 'plus4' | 'c128';

/** Each badge's size in design units; its box on the case is the same. */
export const CBM_BADGE_SIZE: Readonly<Record<CbmBadgeModel, { width: number; height: number }>> = {
  c64: { width: 226, height: 18 },
  vic20: { width: 236, height: 18 },
  c16: { width: 236, height: 18 },
  plus4: { width: 268, height: 18 },
  c128: { width: 168, height: 20 },
};

const NAMES: Readonly<Record<CbmBadgeModel, string>> = {
  c64: 'commodore 64', vic20: 'commodore VIC 20 computer', c16: 'commodore 16',
  plus4: 'commodore plus/4', c128: 'commodore 128 personal computer',
};

export function CbmBadge(props: { model: CbmBadgeModel }) {
  const size = () => CBM_BADGE_SIZE[props.model];
  return (
    <svg
      class="cbm-badge"
      viewBox={`0 0 ${size().width} ${size().height}`}
      role="img"
      aria-label={NAMES[props.model]}
    >
      <Switch>
        <Match when={props.model === 'c64'}>
          <rect x=".4" y=".4" width="225.2" height="17.2" rx="8.6" fill="#978f82" stroke="#7b7467" stroke-width=".8" />
          <Maker colour="#f1efea" />
          <For each={STRIPES}>
            {(colour, i) => (
              <path
                fill={colour}
                d={`M${154.6 - i() * 0.9} ${4 + i() * 2.1}h32l-.8 1.7h-32z`}
              />
            )}
          </For>
          <StrokeText text="64" alphabet={WIDE} x={192} y={7} scale={0.8} weight={3.4} tracking={4.4} round colour="#f1efea" />
        </Match>
        <Match when={props.model === 'vic20'}>
          <rect x=".4" y=".4" width="235.2" height="17.2" rx="8.6" fill="#c79c50" />
          <path d="M9 .4H156L148 17.6H9A8.6 8.6 0 0 1 9 .4Z" fill="#17130f" />
          <Maker colour="#d9b066" />
          <text x="159" y="11.4" class="cbm-badge__vic">VIC</text>
          <text x="187" y="11.4" class="cbm-badge__twenty">20</text>
          <text x="160" y="16.1" class="cbm-badge__small" textLength="46" lengthAdjust="spacing">COMPUTER</text>
          <rect x=".4" y=".4" width="235.2" height="17.2" rx="8.6" fill="none" stroke="#6d5427" stroke-width=".8" />
        </Match>
        <Match when={props.model === 'c16'}>
          <rect x=".4" y=".4" width="235.2" height="17.2" rx="8.6" fill="#29292a" stroke="#77787a" stroke-width=".6" />
          <Maker colour="#c9cbcd" />
          <Bars x={148} />
          <StrokeText text="16" alphabet={WIDE} x={208} y={7} scale={0.72} weight={3.2} tracking={4} round colour="#c9cbcd" />
        </Match>
        <Match when={props.model === 'plus4'}>
          <rect x=".4" y=".4" width="267.2" height="17.2" rx="1.6" fill="#1a1918" stroke="#6a6864" stroke-width=".6" />
          <Maker colour="#c9cbcd" />
          <Bars x={148} />
          <text x="209" y="13" class="cbm-badge__plus4" textLength="50" lengthAdjust="spacingAndGlyphs">plus/4</text>
        </Match>
        <Match when={props.model === 'c128'}>
          <rect x=".4" y=".4" width="167.2" height="19.2" rx="1.6" fill="#a9a5a1" stroke="#8d8883" stroke-width=".6" />
          <StrokeText text="commodore 128" alphabet={WIDE} x={11} y={5} scale={0.64} weight={3} tracking={4.6} round colour="#fbfaf8" />
          <text x="10" y="16.9" class="cbm-badge__pc" textLength="146" lengthAdjust="spacingAndGlyphs">PERSONAL COMPUTER</text>
        </Match>
      </Switch>
    </svg>
  );
}

/** The word POWER on its own little plate, with the lamp beside it. */
export function CbmPower() {
  return <span class="cbm-power">POWER<i /></span>;
}
