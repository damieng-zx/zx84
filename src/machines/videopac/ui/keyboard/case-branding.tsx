/**
 * What the two consoles carry on the case behind the keyboard, traced from
 * photographs on Wikimedia Commons and drawn at its real size against the key
 * pitch.
 *
 *  - G7000: VIDEOPAC COMPUTER in black stencil letters, then the black panel with
 *    the cartridge slot, the Philips shield, a red G7000 and the wordmark. The
 *    wordmark is the maker's own outline (Commons, "Philips logo", public
 *    domain); the rest is traced from "Philips G 7000 Videopac Computer".
 *  - Odyssey²: the name in squared letters over MICROPROCESSOR, and a panel with
 *    bars either side of the slot, MAGNAVOX and the red power button, from
 *    "Magnavox-Odyssey-2-Console-Set".
 *
 * Both panels run to the end of the case, some way past the keys, on a console
 * whose keyboard is not in the middle. They are shortened to end with the keys.
 */

import { For } from 'solid-js';
import { SceneElement, type SceneBox } from '@/ui/components/KeyboardScene.tsx';
import { layoutStrokes, StrokeText } from '@/machines/shared/ui/stroke-lettering.tsx';
import { ROUND } from './lettering.ts';
import { SHEET } from './scene-geometry.ts';

/** Case shown above the keyboard, in scene units. */
export const CASE_TOP = 68;

const PANEL_X = 160;
const PANEL_Y = 11;
const PANEL_H = 52;
const PANEL_W = SHEET.x + SHEET.width - PANEL_X;
const SLOT: SceneBox = { x: 82, y: 9, width: 172, height: 34 };

// ── G7000 ────────────────────────────────────────────────────────────────────

/** The stencil letters, 100 units tall, each in the pieces it is cut into. */
export const STENCIL: Readonly<Record<string, readonly [width: number, d: string]>> = {
  V: [109, 'M0 0H28L64 80L51 103Z M81 0H109L74 67L62 45Z'],
  I: [25, 'M0 0H25V100H0Z'],
  D: [99, 'M0 0H25V100H0Z M39 0H50A49 50 0 0 1 50 100H39V75H49A24 25 0 0 0 49 25H39Z'],
  E: [79, 'M0 0H25V100H0Z M39 0H79V21H39Z M39 39H79V60H39Z M39 78H79V100H39Z'],
  /** The E of COMPUTER has shorter arms. */
  e: [63, 'M0 0H25V100H0Z M36 0H62V21H36Z M36 39H62V60H36Z M36 78H62V100H36Z'],
  O: [109, 'M0 43A55 52 0 0 1 109 43H82A28 27 0 0 0 27 43Z M0 57A55 52 0 0 0 109 57H82A28 27 0 0 1 27 57Z'],
  P: [84, 'M0 0H25V100H0Z M39 0H54A30 30.5 0 0 1 54 61H39V37H52A6 6.5 0 0 0 52 24H39Z'],
  A: [112, 'M45 18L58 -6L112 100H84L73 78H46L59 57H62Z M38 31L52 54L28 100H0Z'],
  C: [104, 'M52 -3A53 53 0 0 0 52 103V77A27 27 0 0 1 52 23Z M65 -3Q89 -1 104 14L87 30Q77 22 65 22Z M65 103Q89 101 104 86L87 70Q77 78 65 78Z'],
  M: [110, 'M0 43L25 58V100H0Z M4 0L54 33L110 0V100H85V46L54 66L4 29Z'],
  U: [86, 'M0 0H24V62Q25 73 36 77V102Q0 97 0 62Z M86 0H62V62Q61 73 50 77V102Q86 97 86 62Z'],
  T: [68, 'M0 0H68V22H0Z M21 35H46V100H21Z'],
  R: [83, 'M0 0H25V100H0Z M38 0H53A30 30.5 0 0 1 53 61H38V37H51A6 6.5 0 0 0 51 24H38Z M43 66H67L82 100H57Z'],
};

/** Left edge of each letter, which the badge fits together by eye. */
const VIDEOPAC_LINES: readonly (readonly [y: number, letters: readonly (readonly [string, number])[]])[] = [
  [6, [['V', 0], ['I', 115], ['D', 145], ['E', 251], ['O', 334], ['P', 451], ['A', 508], ['C', 611]]],
  [130, [['C', 0], ['O', 90], ['M', 203], ['P', 315], ['U', 404], ['T', 496], ['e', 568], ['R', 633]]],
];

function VideopacBadge() {
  return (
    <svg viewBox="0 0 716 236" role="img" aria-label="Videopac computer" fill="#2b2b27">
      <For each={VIDEOPAC_LINES}>
        {([y, letters]) => <For each={letters}>{([ch, x]) => <path d={STENCIL[ch][1]} transform={`translate(${x} ${y})`} />}</For>}
      </For>
    </svg>
  );
}

export const G = 'M87 16A51 51 0 1 0 97 72H69A28 28 0 1 1 72 31Z M53 40H106V62.5H53Z';
const G7000 = `${G} M125 2H196L192 23H125Z M165 34H187L166 100H142Z`;
export const ZERO = 'M0 45.3A52 51 0 0 1 103 45.3H81A29.5 29 0 0 0 22 45.3Z M0 54.7A52 51 0 0 0 103 54.7H81A29.5 29 0 0 1 22 54.7Z';

export const PHILIPS = [
  'M0 36.7V2.8C44.1 2.1 45.9 1.5 60.5 1.9C82.9 2.5 96.5 8.9 106.2 18.7C115.6 28.2 123 42.7 122.6 63.7C122.4 75.8 115 120.3 60.9 123.1C54.5 123.6 40.4 123.1 31.2 123.4L39.9 88.6C61.3 90.4 78.3 83.6 79.2 63.3C80.2 40.6 60 33.3 39.9 36.9Z',
  'M0 156.1V32.1H39.9V156.1Z',
  'M181.9 59.9H224.8V2.9H264.7V156.1H224.8V94.6H181.9V156.1H142V2.9H181.9Z',
  'M302.2 2.9H342V156.1H302.2Z',
  'M419.4 121.4H460.5V156.1H379.6V2.9H419.4Z',
  'M480.3 2.9H520.2V156.1H480.3Z',
  'M558.1 36.7V2.8C602.2 2.1 604 1.5 618.6 1.9C641 2.5 654.5 8.9 664.3 18.7C673.6 28.2 681.1 42.7 680.7 63.7C680.5 75.8 673.1 120.3 619 123.1C612.6 123.6 598.1 123.1 588.8 123.4L597.9 88.6C619.4 90.4 636.4 83.6 637.3 63.3C638.3 40.6 618.1 33.3 598 36.9Z',
  'M558.1 156.1V29.4H597.9V156.1Z',
  'M741.1 56.8L773.8 68.4C795.6 77 800.2 94.5 800 109.5C799.5 144.3 771.7 157.4 749.6 159.2C724.4 161.4 704.9 157.2 698.3 156.1V118.2C718.3 124.3 741.5 124 749.3 121C755.2 118.6 759.7 115.1 759.4 110.5C759.2 108 758.9 104.8 751.4 101.6L721.3 90.6C701.9 83.7 694.4 65.3 695.3 48.9C696.9 15.8 723.3 -0.9 749.7 0C757.9 0.3 768.8 0.1 784.8 2.4V39.9C766.9 35.7 758.5 35.8 749.3 37C739 38.2 734.4 43.6 734.6 49.3C734.7 52.2 737.6 55.3 741.1 56.8Z',
].join('');

export function PhilipsShield(props: { colour?: string }) {
  const colour = () => props.colour ?? '#efeee4';
  return (
    <svg viewBox="0 0 270 342" role="img" aria-label="Philips shield">
      <path d="M10 10H260V210A125 122 0 0 1 10 210Z" fill="none" stroke={colour()} stroke-width="17" />
      <path d={PHILIPS} transform="translate(28 36) scale(0.268 0.32)" fill={colour()} />
      <circle cx="135" cy="213" r="107" fill="none" stroke={colour()} stroke-width="16" />
      <g fill={colour()}>
        <path d="M28 196Q60 184 92 198T158 200T242 190V228Q206 244 172 232T106 230T32 236Z" />
        <path d="M97 122L104 146L128 153L104 160L97 184L90 160L66 153L90 146Z" />
        <path d="M172 244L179 266L202 273L179 280L172 304L165 280L142 273L165 266Z" />
      </g>
    </svg>
  );
}

/** A slot with nothing in it, let into the panel. */
function Slot() {
  return <div class="videopac-slot" style={inPanel(SLOT)} />;
}

function inPanel(box: SceneBox): Record<string, string> {
  const px = (n: number): string => `calc(var(--keyboard-scene-px) * ${n})`;
  return { left: px(box.x), top: px(box.y), width: px(box.width), height: px(box.height) };
}

export function G7000Branding() {
  return (
    <>
      <SceneElement box={{ x: SHEET.x + 4, y: 19, width: 110, height: 36.3 }} class="videopac-print">
        <VideopacBadge />
      </SceneElement>
      <SceneElement box={{ x: PANEL_X, y: PANEL_Y, width: PANEL_W, height: PANEL_H }} class="videopac-panel">
        <Slot />
        <div class="videopac-print" style={inPanel({ x: 10, y: 22, width: 17, height: 21.5 })}><PhilipsShield /></div>
        <div class="videopac-print" style={inPanel({ x: PANEL_W - 122, y: 8.5, width: 110, height: 21.5 })}>
          <svg viewBox="0 0 522 102" role="img" aria-label="G7000" fill="#ee3524">
            <path d={G7000} />
            <For each={[194, 306, 418]}>{x => <path d={ZERO} transform={`translate(${x})`} />}</For>
          </svg>
        </div>
        <div class="videopac-print" style={inPanel({ x: PANEL_W - 62, y: 34, width: 50, height: 10 })}>
          <svg viewBox="0 0 800 160" role="img" aria-label="Philips" fill="#f6f5ee"><path d={PHILIPS} /></svg>
        </div>
      </SceneElement>
    </>
  );
}

// ── Odyssey² ─────────────────────────────────────────────────────────────────

/** A line of round capitals, stretched to the width and height measured. */
function RoundLine(props: { text: string; weight: number; tracking: number; colour: string }) {
  const width = () => layoutStrokes(props.text, ROUND, props.tracking).width;
  const half = () => props.weight / 2;
  return (
    <svg
      viewBox={`${-half()} ${-half()} ${width() + props.weight} ${100 + props.weight}`}
      preserveAspectRatio="none" role="img" aria-label={props.text}
    >
      <StrokeText
        text={props.text} alphabet={ROUND} x={0} y={0} scale={1}
        weight={props.weight} tracking={props.tracking} level={[0, 100]} colour={props.colour}
      />
    </svg>
  );
}

/** ODYSSEY, 150 tall: thin outlines, each with one part filled in. */
const ODYSSEY_LINES = [
  'M18 4H79Q93 4 93 18V132Q93 146 79 146H18Q4 146 4 132V18Q4 4 18 4Z',
  'M136 4H194Q214 4 214 24V126Q214 146 194 146H136',
  'M246 0V50L274 80M322 0V50L294 80',
  'M426 38V4H351V72H426V146H351',
  'M533 38V4H458V72H533V146H458',
  'M640 4H564V76H636M564 146H640',
  'M664 0V50L692 80M744 0V50L716 80',
].join('');
const ODYSSEY_FILLS = [
  'M97 96H82Q70 98 70 112V128Q70 144 54 150H84Q97 150 97 136Z',
  'M122 0H149V150H122Z',
  'M264 70L271 80V150H297V80L304 70Z',
  'M347 112H371V130Q372 143 386 146V150H347Z',
  'M454 112H478V130Q479 143 493 146V150H454Z',
  'M560 60Q564 76 588 76V130Q588 144 604 150H560Z',
  'M682 70L691 80V150H717V80L726 70Z',
].join('');

/** The raised 2: one red line with a paler one along its middle. */
const SQUARED_2 = 'M8 14H128Q146 14 146 30V38Q146 53 128 53H32Q14 53 14 68V93H160';

function OdysseyBadge() {
  return (
    <>
      <SceneElement box={{ x: SHEET.x + 4, y: 23, width: 85, height: 20 }} class="videopac-print">
        <svg viewBox="0 0 748 150" preserveAspectRatio="none" role="img" aria-label="Odyssey">
          <path d={ODYSSEY_LINES} fill="none" stroke="#262626" stroke-width="10" />
          <path d={ODYSSEY_FILLS} fill="#262626" />
        </svg>
      </SceneElement>
      <SceneElement box={{ x: SHEET.x + 4, y: 47, width: 85, height: 8 }} class="videopac-print">
        <RoundLine text="MICROPROCESSOR" weight={15} tracking={24} colour="#262626" />
      </SceneElement>
      <SceneElement box={{ x: SHEET.x + 97, y: 13, width: 22, height: 15 }} class="videopac-print">
        <svg viewBox="0 0 168 107" preserveAspectRatio="none" role="img" aria-label="2" fill="none">
          <path d={SQUARED_2} stroke="#d8321f" stroke-width="27" />
          <path d={SQUARED_2} stroke="#d9d7d4" stroke-width="6" />
        </svg>
      </SceneElement>
    </>
  );
}

/** Bars that thin out away from `x`, to the right, or to the left if `back`. */
function bars(x: number, y: number, height: number, count: number, back = false): SceneBox[] {
  const out: SceneBox[] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    const width = Math.max(0.6, 3.4 - i * 0.5);
    out.push({ x: back ? x - at - width : x + at, y, width, height });
    at += width + (i < 5 ? 0.55 : 1.3);
  }
  return out;
}

const ODYSSEY_SLOT: SceneBox = { ...SLOT, x: 70 };
const RIGHT = ODYSSEY_SLOT.x + ODYSSEY_SLOT.width;
const ODYSSEY_BARS: readonly SceneBox[] = [
  ...bars(ODYSSEY_SLOT.x - 3, 7, 38, 27, true),
  ...bars(RIGHT + 3, 7, 38, 13),
  ...bars(RIGHT + 60, 17, 20, 10, true),
  ...bars(RIGHT + 89, 17, 20, 12),
];

export function OdysseyBranding() {
  return (
    <>
      <OdysseyBadge />
      <SceneElement box={{ x: PANEL_X, y: PANEL_Y, width: PANEL_W, height: PANEL_H }} class="videopac-panel">
        <div class="videopac-slot" style={inPanel(ODYSSEY_SLOT)} />
        <svg class="videopac-bars" viewBox={`0 0 ${PANEL_W} ${PANEL_H}`} fill="#e4e2de">
          <For each={ODYSSEY_BARS}>{b => <rect x={b.x} y={b.y} width={b.width} height={b.height} />}</For>
        </svg>
        <div class="videopac-print" style={inPanel({ x: RIGHT + 41, y: 6.5, width: 68, height: 8.6 })}>
          <RoundLine text="MAGNAVOX" weight={15} tracking={21} colour="#f2f0ec" />
        </div>
        <div class="videopac-power" style={inPanel({ x: RIGHT + 63, y: 16.5, width: 23, height: 21 })} />
        <div class="videopac-print" style={inPanel({ x: RIGHT + 62, y: 40.3, width: 25, height: 5 })}>
          <RoundLine text="POWER" weight={11} tracking={24} colour="#c5262b" />
        </div>
      </SceneElement>
    </>
  );
}
