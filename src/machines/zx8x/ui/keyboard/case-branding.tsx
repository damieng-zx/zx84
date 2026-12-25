/**
 * What the ZX80 and ZX81 carry on the case above the keys, traced from
 * photographs of the machines and drawn at its real size against the key pitch.
 *
 * The ZX80 is printed: `sinclair` in black over an outlined amber ZX80 whose
 * letters run into each other, and a black label listing the functions that have
 * no key. The ZX81 is moulded: `sinclair` in the case's own black near the back,
 * and a small ZX81 in plain capitals, painted red, just above the keys.
 *
 * Only the empty case between them is closed up, so nothing moves sideways and
 * the marks keep their order.
 */

import { For } from 'solid-js';
import { SceneElement } from '@/ui/components/KeyboardScene.tsx';
import { SinclairWordmark } from '@/machines/shared/ui/sinclair-lettering.tsx';
import { StrokeText, type Alphabet } from '@/machines/shared/ui/stroke-lettering.tsx';

/** How much case each machine shows above its keys, in scene units. */
export const ZX80_CASE_TOP = 106;
export const ZX81_CASE_TOP = 106;

/** ZX80, in the photograph's pixels: Z joins X and 8 joins 0, each pair one outline. */
const ZX80_FIGURES = [
  'M130 322H597L708 430L820 322H945L790 468L962 613H824L708 508L592 615H118V550L385 385H130Z',
  'M535 384L623 468L532 549H262Z',
  'M1040 320H1262Q1325 320 1345 360Q1375 320 1440 320H1640Q1757 320 1757 463Q1757 605 1640 605H1455'
    + 'Q1375 605 1352 548Q1330 607 1275 607H1042Q957 607 957 540Q957 478 1018 463Q957 448 957 386Q957 320 1040 320Z',
  'M1080 374H1222Q1253 374 1253 404.5Q1253 435 1222 435H1080Q1048 435 1048 404.5Q1048 374 1080 374Z',
  'M1080 487H1230Q1262 487 1262 518.5Q1262 550 1230 550H1080Q1048 550 1048 518.5Q1048 487 1080 487Z',
  'M1490 385H1612Q1662 385 1662 436V488Q1662 540 1612 540H1490Q1440 540 1440 488V436Q1440 385 1490 385Z',
  'M1292 459L1334 441Q1336 466 1343 494Z',
].join('');

/** ZX81 in a hundred-unit cap height. The 1 is a bare bar. */
const ZX81_FIGURES = [
  'M2 0H82V17L29 83H84V100H0V83L53 17H2Z',
  'M95 0H122L138 31L154 0H180L151 48L182 100H154L137 67L119 100H93L124 48Z',
  // The 8 is two rings; the holes wind the other way.
  'M228 0A36 27.5 0 0 1 228 55A36 27.5 0 0 1 228 0Z M228 14A17 13.5 0 0 0 228 41A17 13.5 0 0 0 228 14Z',
  'M228 41A40 30 0 0 1 228 101A40 30 0 0 1 228 41Z M228 55A20 15.5 0 0 0 228 86A20 15.5 0 0 0 228 55Z',
  'M281 0H303V100H281Z',
].join('');

/** The label's wide, light capitals, in a 26 by 20 box; free ends run past it,
 *  for `level` to trim. */
const EXTENDED: Alphabet = {
  A: { d: 'M-1.65 23L11 0H15L27.65 23M4.5 13H21.5', width: 26 },
  B: { d: 'M0 0H17Q23 0 23 5Q23 9.5 17 9.5H0M17 9.5Q24 9.5 24 14.5Q24 20 17 20H0V0', width: 24 },
  C: { d: 'M25 5Q24 0 18 0H7Q0 0 0 7V13Q0 20 7 20H18Q24 20 25 15', width: 25 },
  D: { d: 'M0 0H15Q25 0 25 10Q25 20 15 20H0Z', width: 25 },
  E: { d: 'M24 0H0V20H24M0 10H22', width: 24 },
  F: { d: 'M22 0H0V23M0 10H20', width: 22 },
  G: { d: 'M25 4Q24 0 18 0H7Q0 0 0 7V13Q0 20 7 20H18Q25 20 25 14V11H14', width: 25 },
  H: { d: 'M0 -3V23M24 -3V23M0 10H24', width: 24 },
  I: { d: 'M0 -3V23', width: 0 },
  K: { d: 'M0 -3V23M27.5 -3L0 12M8 8L26.75 23', width: 23 },
  L: { d: 'M0 -3V20H20', width: 20 },
  N: { d: 'M0 23V0L24 20V-3', width: 24 },
  O: { d: 'M7 0H19Q26 0 26 7V13Q26 20 19 20H7Q0 20 0 13V7Q0 0 7 0Z', width: 26 },
  P: { d: 'M0 23V0H18Q24 0 24 6Q24 12 18 12H0', width: 24 },
  R: { d: 'M0 23V0H18Q24 0 24 5.5Q24 11 18 11H0M18 11Q24 11 24 16V23', width: 24 },
  S: { d: 'M23 4Q22 0 17 0H6Q0 0 0 5Q0 10 6 10H18Q24 10 24 15Q24 20 18 20H6Q0 20 0 15.5', width: 24 },
  T: { d: 'M0 0H26M13 0V23', width: 26 },
  U: { d: 'M0 -3V13Q0 20 7 20H18Q25 20 25 13V-3', width: 25 },
  $: { d: 'M19 4Q18 0 14 0H5Q0 0 0 5Q0 10 5 10H15Q20 10 20 15Q20 20 15 20H5Q0 20 0 15.5M10 -3V23', width: 20, tall: true },
};

/** The functions typed out in full: text, and its place on a 432 by 158 label. */
const INTEGRAL_FUNCTIONS: readonly (readonly [text: string, x: number, y: number])[] = [
  ['CHR $', 11, 73], ['PEEK', 166, 73], ['USR', 336, 73],
  ['STR $', 11, 101], ['CODE', 166, 101], ['ABS', 336, 101],
  ['TL $', 11, 129], ['RND', 166, 129],
];

function IntegralFunctions() {
  const line = (text: string, x: number, y: number, colour: string) => (
    <StrokeText text={text} alphabet={EXTENDED} x={x} y={y} scale={0.88} weight={3.2} tracking={5.4} round level={[0, 20]} colour={colour} />
  );
  return (
    <svg viewBox="0 0 432 158" role="img" aria-label="Integral functions: CHR$ STR$ TL$ PEEK CODE RND USR ABS">
      <rect width="432" height="158" rx="3" fill="#17130f" />
      {line('INTEGRAL FUNCTIONS', 11, 22, '#f2f0ea')}
      <For each={INTEGRAL_FUNCTIONS}>{([text, x, y]) => line(text, x, y, '#e8a326')}</For>
    </svg>
  );
}

export function Zx80Branding() {
  return (
    <>
      <SceneElement box={{ x: 33, y: 8, width: 246, height: 33.8 }} class="zx80-print">
        <SinclairWordmark colour="#1c1a18" />
      </SceneElement>
      <SceneElement box={{ x: 30.5, y: 48.5, width: 250.5, height: 51.5 }} class="zx80-print">
        {/* The camera looked at the case a little from the front; this undoes that. */}
        <svg viewBox="110 314 1656 308" preserveAspectRatio="none" role="img" aria-label="ZX80">
          <path d={ZX80_FIGURES} fill="#dd9a1d" fill-rule="evenodd" stroke="#1c1a18" stroke-width="7" stroke-linejoin="round" />
        </svg>
      </SceneElement>
      <SceneElement box={{ x: 374, y: 57.6, width: 116, height: 42.4 }} class="zx80-print">
        <IntegralFunctions />
      </SceneElement>
    </>
  );
}

export function Zx81Branding() {
  return (
    <>
      <SceneElement box={{ x: 16, y: 7, width: 262, height: 36 }} class="zx81-moulding">
        <SinclairWordmark colour="#1b1c1e" moulded />
      </SceneElement>
      <SceneElement box={{ x: 14, y: 55, width: 87, height: 28.7 }} class="zx81-moulding zx81-moulding--red">
        <svg viewBox="0 0 303 100" role="img" aria-label="ZX81"><path d={ZX81_FIGURES} /></svg>
      </SceneElement>
    </>
  );
}
