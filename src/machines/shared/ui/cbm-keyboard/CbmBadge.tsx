/**
 * The badges on Commodore's cases: the C= logo and the wide rounded
 * `commodore`, then each machine's own stripes and model name. Traced from
 * photographs of the machines, in keyboard design units.
 */

import './badges.css';
import { For, Match, Switch } from 'solid-js';
import { layoutStrokes, StrokeText, type Alphabet } from '../stroke-lettering.tsx';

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

/** A line of the wide lettering, sized to fill `width`. */
function Wide(props: { text: string; x: number; y: number; width: number; weight: number; tracking: number; colour: string }) {
  const scale = () => props.width / (layoutStrokes(props.text, WIDE, props.tracking).width + props.weight);
  return (
    <StrokeText
      text={props.text} alphabet={WIDE} x={props.x + props.weight / 2 * scale()} y={props.y}
      scale={scale()} weight={props.weight} tracking={props.tracking} round colour={props.colour}
    />
  );
}

/** The logo and maker's name: the same lettering on every badge, but each has
 *  its own size and place for it. `middle` is the centre line of both. */
export function Maker(props: { colour: string; logoX: number; logo: number; x: number; width: number; middle: number }) {
  const scale = () => props.logo / 508;
  // The x-height is 8 units of a line 148.9 long.
  const lift = () => 4 * props.width / 148.9;
  return (
    <>
      <path
        fill={props.colour} d={LOGO}
        transform={`translate(${props.logoX} ${props.middle - 254 * scale()}) scale(${scale()}) translate(-262 0)`}
      />
      <Wide text="commodore" x={props.x} y={props.middle - lift()} width={props.width} weight={2.9} tracking={4} colour={props.colour} />
    </>
  );
}

/** The 64's five stripes, red down to blue. */
const STRIPES = ['#c8372d', '#e08a35', '#ecd04a', '#5aa155', '#4a8fc6'];

/** The rows of coloured bars, as [colour, how many of them]. */
type BarRun = readonly [string, number];
const C16_BARS: readonly BarRun[] = [['#2f8fdc', 4], ['#2aa368', 7], ['#efd638', 5], ['#e8892f', 4], ['#d8322b', 4]];
const PLUS4_BARS: readonly BarRun[] = [
  ['#2f8fcb', 6], ['#2f9f74', 7], ['#92bd55', 5], ['#cfd25c', 5], ['#d9a146', 6], ['#d4603a', 3], ['#cc2b30', 4],
];

function Bars(props: { runs: readonly BarRun[]; x: number; y: number; width: number; height: number }) {
  const colours = () => props.runs.flatMap(([colour, count]) => Array<string>(count).fill(colour));
  // Each bar is two thirds of its pitch wide; the last has no gap after it.
  const pitch = () => props.width / (colours().length - 1 / 3);
  return (
    <For each={colours()}>
      {(colour, i) => <rect x={props.x + i() * pitch()} y={props.y} width={pitch() * 2 / 3} height={props.height} fill={colour} />}
    </For>
  );
}

export type CbmBadgeModel = 'c64' | 'vic20' | 'c16' | 'plus4' | 'c128';

/** Each badge's size in design units; its box on the case is the same. Measured
 *  in key pitches (40 units) from photographs with the perspective taken out. */
export const CBM_BADGE_SIZE: Readonly<Record<CbmBadgeModel, { width: number; height: number }>> = {
  c64: { width: 226, height: 18 },
  vic20: { width: 239, height: 18 },
  c16: { width: 206, height: 18 },
  plus4: { width: 288, height: 21 },
  c128: { width: 142, height: 22 },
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
          <Maker colour="#f1efea" logoX={8.5} logo={13} x={27} width={95} middle={9} />
          <For each={STRIPES}>
            {(colour, i) => <path fill={colour} d={`M${128.5 - i() * 1.1} ${3.2 + i() * 2.4}h56.5l-1 2h-56.5z`} />}
          </For>
          <Wide text="64" x={187} y={6.8} width={30} weight={3.8} tracking={4.6} colour="#f1efea" />
        </Match>
        <Match when={props.model === 'vic20'}>
          <rect x=".4" y=".4" width="238.2" height="17.2" rx="8.6" fill="#c9b27a" />
          <path d="M9 .4H160L152 17.6H9A8.6 8.6 0 0 1 9 .4Z" fill="#17130f" />
          <Maker colour="#cdb57c" logoX={25} logo={14} x={43} width={106} middle={9} />
          <text x="165" y="11" class="cbm-badge__vic" textLength="30" lengthAdjust="spacingAndGlyphs">VIC</text>
          <text x="198" y="11" class="cbm-badge__twenty" textLength="28" lengthAdjust="spacingAndGlyphs">20</text>
          <text x="173" y="15.8" class="cbm-badge__small" textLength="32" lengthAdjust="spacingAndGlyphs">COMPUTER</text>
          <rect x=".4" y=".4" width="238.2" height="17.2" rx="8.6" fill="none" stroke="#7d6c44" stroke-width=".8" />
        </Match>
        <Match when={props.model === 'c16'}>
          <rect x=".4" y=".4" width="205.2" height="17.2" rx="8.6" fill="#29292a" stroke="#a9aaac" stroke-width=".7" />
          <Maker colour="#c9cbcd" logoX={5} logo={12.5} x={21} width={86} middle={9} />
          <Bars runs={C16_BARS} x={111} y={4} width={68} height={10} />
          <Wide text="16" x={182} y={7} width={18.5} weight={3.8} tracking={4.8} colour="#c9cbcd" />
        </Match>
        <Match when={props.model === 'plus4'}>
          <rect x=".4" y=".4" width="287.2" height="20.2" rx="1.4" fill="#1a1918" stroke="#4d4b48" stroke-width=".6" />
          <Maker colour="#d6d5d2" logoX={3} logo={15.5} x={21} width={92} middle={10.5} />
          <Bars runs={PLUS4_BARS} x={117} y={6} width={117} height={9} />
          <text x="238" y="14" class="cbm-badge__plus4" textLength="47" lengthAdjust="spacingAndGlyphs">plus/4</text>
        </Match>
        <Match when={props.model === 'c128'}>
          <rect x=".4" y=".4" width="141.2" height="21.2" rx="1.6" fill="#a19894" stroke="#8d8480" stroke-width=".6" />
          <Wide text="commodore 128" x={14} y={5.6} width={113} weight={3} tracking={4} colour="#fbfaf8" />
          <text x="15" y="18.4" class="cbm-badge__pc" textLength="112" lengthAdjust="spacingAndGlyphs">PERSONAL COMPUTER</text>
        </Match>
      </Switch>
    </svg>
  );
}

/** The word POWER on its own little pill, with the lamp's red dome beside it. */
export function CbmPower() {
  return <span class="cbm-power">POWER<i /></span>;
}

/** The 128's lamp: a dark window with POWER moulded into the case beneath it. */
export function C128Power() {
  return <span class="cbm-power-window"><i />POWER</span>;
}
