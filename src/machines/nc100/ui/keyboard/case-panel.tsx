/**
 * The panel round the Notepad's screen, without the screen: the names above it,
 * and the word processor's key guide below. Measured from a photograph of a UK
 * machine and drawn in the keyboard's own units. "Amstrad" and "Notepad"
 * are outlines traced from it, with the photograph's tilt taken out.
 *
 * Then the NC200's lid and hinge, which have the same name and the same guide.
 */

import { For } from 'solid-js';
import { NC100_PANEL, NC200_CASE } from './scene-geometry.ts';

/** "Amstrad" from the start of its baseline, twenty to a keyboard unit. */
const AMSTRAD =
  'M180-264l5-1 13 5 2 10 9 13 25 65 8 14 1 9 6 10 6 18 27 65 6 9 1 9 7 10 18 8 3 5-1 5-14 8-61 1-37-2-5'
  + '-4 0-4 5-9 12-15 0-5-6-23-7-14-8-8-43-5-9 2-28 0-14 6-4 4-10 14-8 24 1 9 10 9 1 5-4 11-10 3-32 0-24 '
  + '0-7-2-5-5-1-9 4-5 14-7 10-8 15-19 108-182zM1484-282l14-2 10 1 5 5 4 14-3 23-3 38 2 14-9 94-2 56 1 5 '
  + '9 8 0 6-5 7-9 6-38 9-28-7-28 6-24 3-32-5-21-9-23-18-7-9 0-9-5-14-5-3-3 8 0 14 13 13-3 10-12 8-38 12-14'
  + '-1-14-5-42 9-37-2-17-11-10-14-2-18 4-14 15-15 19-12 25-8 36-5 9-5 8-15-2-19-6-9-14-7-11 3-17 31-14 9'
  + '-19 5-14-4-9-9-24-2-14-6-18 2-8 6-7 10-5 33-2 38 9 23-2 4-4 5-9 3-57-1-9-2-7-6 0-5 16-19 4-19-1-24 4'
  + '-47-12-23 2-4 7-5 15-8 38-8 4 1 14 12 5 1 14-8 28-9 19 8 3 6 2 15 4 2 10-10 37-17 19-5 42-2 28 6 10 '
  + '9 10 16 8 50 1-4 4-3 4-16 11-14 20-20 17-11 18-8 24-4 47 0 9-3 5-10 0-10 3-14 1-33-11-13-2-5 1-5 12-10'
  + 'zM900-212l12-3 4 3 5 9 1 19 4 5 14 6 22 1 4 10-3 5-4 3-15 5-14 1-12 11-3 42-4 19 0 33 10 10 9 2 14-3'
  + ' 6 3 2 5-1 5-8 9-31 14-14 2-24-3-14-9-9-10-4-23 8-94-4-9-19-7-8 7-4 15-7 4-4 0-7-4-22-23-9-3-9-1-10 '
  + '2-10 8-2 5 3 9 5 6 10 8 32 14 15 12 11 14 5 14-1 24-4 9-12 16-19 11-23 5-28 4-43-3-18-11-24 10-51 1-14'
  + '-3-6-8 14-29 6-80-5-16-28-6-10 1-12 14-5 9 1 14-4 14-4 52 9 23-2 5-6 5-14 4-9-2-43 2-8-2-4-4-1-5 18-33'
  + ' 2-38 2-9 0-33 0-5-9-10-14-3-14 2-9 4-8 9-4 9-6 76 3 14 7 9-2 9-6 5-22 4-46-1-10-3-8-7 7-9 11-10 5-19'
  + ' 2-47 4-14-2-15-8-17 5-10 22-12 32-6 10 1 9 8 5 0 14-3 14-6 28-5 33 5 23 16 10-2 18-9 38-10 19 1 18 '
  + '8 12 14 5 18 0 42-4 15 1 9-5 28 9 19 6 2 6-12 1-9 3-5 9-6 9 2 14 20 19 12 23 2 10-6 6-8 2-5-4-9-17-14'
  + '-21-9-9-7-14-6-17-23-2-9 1-24 14-21 9-8 33-12 28 1 19-2 19 4 14 6 9 0zM157-174l-9 6-19 32-1 10 1 5 5'
  + ' 3 37 1 7-6 3-14-19-37zM1404-153l-19 6-19 19-7 28 2 28 18 28 11 10 9 5 28 3 5-3 6-8 5-19 3-77-5-9-9-7'
  + 'zM1193-67l-12 10-5 10 1 4 4 10 7 6 5 2 9-1 14-8 5-24-5-9-4-2-10-1z';

/** "Notepad", from the same origin and to the same scale. */
const NOTEPAD =
  'M1839-101l10-1 5 6 4 18-2 28-37 151-18 47-10 20-12 10-14 2-6-2-9-9-29-93-11-46-6-18-5-7-11 11-18 52-16'
  + ' 38-1 10-15 30-12 31-35 63-23 23-19 5-6-3-5-5 1-9 17-24 33-62 16-40 16-46 41-93 4-16 16-24 12-10 14-2'
  + ' 10 2 13 8 1 10 9 23 16 51 9 37 8 22 5 3 9-25 3-24 7-24 4-28 9-28 6-29 12-23zM2645-319l8 0 5 4 3 9 0'
  + ' 19-7 28-3 33-7 19-10 38 3 4 4-1 14-13 11-5 7 5 1 4-1 5-8 12-27 27-28 5-20 15-14 3-10 0-14-8-5 0-9 5'
  + '-14 16-14 9-28 10-14 8-19 5-23-7-57 35-32 15-19 1-4 6-2 14 0 47-7 19-6 5-9 1-5-2-3-4-4-14 1-28 5-42-4'
  + '-13-37 34-38 22-14 5-19 3-14-3-9-5-9 1-57 43-18 6-5-1-9-8-5-13-5-2-4 2-24 15-23 11-28 27-38 21-33 3-14'
  + '-6-6-7-8-15-3-13 2-23 13-24 14-19 16-18 33-23 19-6 19 9 18-1 10 3 6 8 4 10-1 23 2 5 3 2 4-2 7-5 35-48'
  + ' 13-29-3-11-9 0-10-7 1-9 18-13 9-3 5-4 21-52 3-5 9-8 9-2 5 2 5 6-2 20-5 19 2 7 7 6 4 10-2 4-18 13-9 '
  + '12-12 33-6 28-6 15-1 14 1 2 4 0 4-3 12-9 18-20 22-43 19-24 24-19 21-10 16-5 10 2 9 4 6 7 2 14-3 13-11'
  + ' 15-22 22-46 27 4 6 15-1 27-17 14-13 42-48 28-48 10-6 23-5 24-14 28-3 12 11 11 20 5-2 7-14 12-15 28-23'
  + ' 19-9 9-7 23-5 8 4 3 5-2 42 5 2 29-50 23-22 14-8 9-9 11-42 3-19 5-14 9-10zM2590-188l-14 26-1 19 5 5 '
  + '10-5 4-5 9-20-1-19-3-3zM2501-165l-13 6-16 14-14 17-9 17 1 9 4 6 10-2 15-19 19-33 4-10zM2365-119l-8 6'
  + '-26 38-5 10-4 14 2 5 8 1 14-9 15-17 12-29 4-14-3-5zM2219-76l-14 9-18 19-3 11 3 2 8-3 20-15 11-18-2-5'
  + 'zM1943 13l-27 24-14 24-3 19 2 9 4 9 10 5 9-2 19-13 10-15 1-4-7-10-2-9 0-19 3-16z';

/** "friendly", the lines of its script, twenty-one to a keyboard unit. */
const FRIENDLY =
  'M208 185C196 235 166 330 140 410C120 470 92 540 110 557C135 575 180 530 194 460C202 415 188 400 205 385C245 362 275 320 300 270'
  + 'M100 390C125 378 150 360 165 335M283 278C305 262 325 260 347 268C352 290 318 340 326 376C345 388 405 330 442 262'
  + 'C425 300 408 335 425 350C455 348 495 318 530 285C575 262 582 226 556 224C520 232 497 300 520 325C560 335 600 290 628 240L610 300'
  + 'C640 260 680 212 712 204C712 235 684 265 692 290C722 284 740 262 752 240C765 212 785 198 806 206M806 206C780 212 755 240 760 262'
  + 'C780 268 810 225 820 195L852 95C835 150 800 225 812 246C840 240 900 150 912 100C905 145 872 215 884 235C905 235 930 205 948 170'
  + 'C934 195 932 215 948 213C966 208 986 182 996 158C988 205 978 250 962 280';

/** What each of the top row's keys does with Function and with Control, and the
 *  lengths the words are printed at. */
const GUIDE: readonly (readonly [
  key: string, withFunction: string, width: number, withControl: string, width: number,
])[] = [
  ['1', 'Spell text', 23.5, 'Spell word', 26.1],
  ['2', 'Documents', 27.3, 'Insert line', 24.1],
  ['3', 'Configure', 23.2, 'Delete line', 26.1],
  ['4', 'Codes on/off', 30.2, 'Insert on/off', 29.9],
  ['5', 'Find', 10, 'Find previous', 29.7],
  ['6', 'Replace', 18.3, 'Find next', 21.7],
  ['7', 'Layout', 15.6, 'Bold', 10.3],
  ['8', 'Status', 15, 'Underline', 22.3],
  ['9', 'Mark block', 25.5, 'Page back', 23.5],
  ['0', 'Copy block', 25.2, 'Page forward', 30.4],
  ['\u2212', 'Move block', 26.6, 'Italic', 11.4],
  ['=', 'Word count', 27.3, 'Centre', 15.6],
  ['Del\u2192', 'Delete block', 29.7, 'Delete end', 25.5],
  ['\u2190Del', 'Delete text', 26.4, 'Delete start', 28.4],
];
const GUIDE_X = 40;
const GUIDE_PITCH = 35.2;

const WHITE = '#dcdade';
const YELLOW = '#ecd84c';
const BLUE = '#7db9ee';
const SANS = 'Helvetica, Arial, sans-serif';

/** The key guide, over a panel whose bottom edge is at `bottom`. */
function KeyGuide(props: { bottom: number }) {
  return (
    <g font-family={SANS} font-size="6.2" font-weight="500">
      <text x="5" y={props.bottom - 11.8} fill={YELLOW} textLength="25" lengthAdjust="spacingAndGlyphs">Function</text>
      <text x="4.5" y={props.bottom - 4} fill={WHITE} textLength="21.5" lengthAdjust="spacingAndGlyphs">Control</text>
      <For each={GUIDE}>
        {([key, fn, fnWidth, control, controlWidth], i) => (
          <g transform={`translate(${GUIDE_X + i() * GUIDE_PITCH} ${props.bottom})`}>
            <text x="1" y="-20" fill={WHITE} font-size="7.8">{key}</text>
            <text y="-11.8" fill={YELLOW} textLength={fnWidth} lengthAdjust="spacingAndGlyphs">{fn}</text>
            <text y="-4" fill={WHITE} textLength={controlWidth} lengthAdjust="spacingAndGlyphs">{control}</text>
          </g>
        )}
      </For>
    </g>
  );
}

export function Nc100Panel() {
  const { width, height, step } = NC100_PANEL;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Amstrad Notepad Computer NC100">
      <path
        d={`M3 0H${step.x}L${step.x + step.width} ${step.height}H${width - 3}l3 3V${height}H0V3Z`}
        fill="#2b292d" stroke="#17161a" stroke-width=".8"
      />
      <g transform="translate(36 25)">
        <path d={AMSTRAD} transform="scale(.05)" fill={BLUE} fill-rule="evenodd" />
        <path d={NOTEPAD} transform="scale(.05)" fill={WHITE} fill-rule="evenodd" />
        <text x="126.4" y="-.4" fill={WHITE} font-family={`'Gill Sans', 'Gill Sans MT', ${SANS}`} font-size="5.7" font-weight="600" textLength="50.2" lengthAdjust="spacingAndGlyphs">COMPUTER</text>
        <text x="182.2" y="-.4" fill={WHITE} font-family={`'Gill Sans', 'Gill Sans MT', ${SANS}`} font-size="5.7" font-weight="600" textLength="28.6" lengthAdjust="spacingAndGlyphs">NC100</text>
      </g>
      <g transform="translate(445.4 28)">
        <text x="3" y="10.6" fill="none" stroke="#8d8a90" stroke-width=".7" font-family={SANS} font-size="10.2" font-weight="700" textLength="27" lengthAdjust="spacingAndGlyphs">User</text>
        <path d={FRIENDLY} transform="scale(.0473)" fill="none" stroke={BLUE} stroke-width="22" stroke-linecap="round" stroke-linejoin="round" />
      </g>
      <KeyGuide bottom={height} />
    </svg>
  );
}

/** The NC200's lid below the screen's name, and the hinge: the block with the
 *  sounder's three waved slots and the lid's catch, the strip of controls under
 *  it, and the bar that runs on to the right. The power button is drawn here and
 *  pressed through the key laid over it. */
export function Nc200Case() {
  const { width, height } = NC200_CASE;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Amstrad NC200 Notebook">
      <path d={AMSTRAD} transform="translate(273.6 15) scale(.05)" fill={WHITE} fill-rule="evenodd" />
      <g transform="translate(47 19)">
        <rect width="536" height="32" fill="#0f1014" />
        <KeyGuide bottom={31} />
      </g>
      <rect x="301" y="56" width="329" height="26" fill="#34363f" />
      <path d="M301 60H630M301 74H630" stroke="#565964" stroke-width="1.4" />
      <path d="M301 82H630V84H301Z" fill="#14151a" />
      <path d="M54 54H299V84H54Z" fill="#2a2b33" stroke="#17181d" stroke-width=".8" />
      <For each={[0, 1, 2]}>
        {(i) => (<>
          <path d={`M89 ${60.8 + i * 7.4}q9 -2.4 18.5 0t18.5 0`} fill="none" stroke="#50525d" stroke-width="1.8" stroke-linecap="round" />
          <path d={`M89 ${60 + i * 7.4}q9 -2.4 18.5 0t18.5 0`} fill="none" stroke="#0a0b0e" stroke-width="1.8" stroke-linecap="round" />
        </>)}
      </For>
      <rect x="236" y="60" width="50" height="17" fill="#15161a" />
      <rect x="236" y="66" width="50" height="4" fill="#3a3c46" />
      <rect x="55" y="85" width="246" height="14" fill="#383a44" />
      <text x="116" y="94.4" fill={WHITE} font-family={SANS} font-size="7.2" font-weight="600" textLength="25" lengthAdjust="spacingAndGlyphs">On/Off</text>
      <circle cx="157" cy="92" r="5.8" fill="#17181d" stroke="#5a5c67" stroke-width=".9" />
      <rect x="193" y="87.6" width="85" height="8.8" rx="4.4" fill="#22232a" stroke="#17181d" stroke-width=".7" />
      <circle cx="290" cy="92" r="4.2" fill="#22232a" stroke="#17181d" stroke-width=".7" />
    </svg>
  );
}

/** Six slots over the sounder, 50 by 26. */
export function Nc100Speaker() {
  return (
    <svg viewBox="0 0 50 26" aria-hidden="true">
      <For each={[0, 1, 2, 3, 4, 5]}>
        {(i) => (<>
          <rect x="0" y={i * 4.8 + 0.6} width="50" height="1.6" rx=".8" fill="#7a7b84" />
          <rect x="0" y={i * 4.8} width="50" height="1.6" rx=".8" fill="#121115" />
        </>)}
      </For>
    </svg>
  );
}
