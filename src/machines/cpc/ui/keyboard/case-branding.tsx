/**
 * The badge strips on the CPC cases, measured from photographs in keys: the
 * 464's and 664's one recessed panel, the 6128's pair of plates, and the lid of
 * the 464 Plus and 6128 Plus with the names moulded into it.
 */

import { For } from 'solid-js';
import { AmstradName } from '@/machines/shared/ui/amstrad-lettering.tsx';

const RED = '#e8423e';
const GREEN = '#4fb95a';
const BLUE = '#3f79cf';
const SILVER = '#cfd4d6';

/** The 464's and 664's panel, 636.5 by 44. */
export function CpcPanel(props: { model: '464' | '664' }) {
  return (
    <svg viewBox="0 0 636.5 44" role="img" aria-label={`AMSTRAD 64k COLOUR PERSONAL COMPUTER CPC ${props.model}`}>
      <AmstradName x={23} baseline={34.5} width={92} colour="#dcdad0" />
      <text x="125" y="34.5" fill="#c3c8c9" font-family="Helvetica, Arial, sans-serif" font-size="10.5" textLength="183">64k COLOUR PERSONAL COMPUTER</text>
      <text x="428" y="34" fill={SILVER} font-family="'Bahnschrift Light', 'Arial Narrow', Helvetica, sans-serif" font-weight="300" font-size="26" textLength="79" lengthAdjust="spacingAndGlyphs">CPC {props.model}</text>
      {/* Three slanted blocks in a silver plate, split along the middle. */}
      <rect x="514" y="17.5" width="49" height="17" rx="1" fill={SILVER} />
      <path d="M515.5 19H532.3L528.3 33H515.5Z" fill={RED} />
      <path d="M533.8 19H547.3L543.3 33H529.8Z" fill={GREEN} />
      <path d="M548.8 19H561.5V33H544.8Z" fill={BLUE} />
      <path d="M514 26H563" stroke={SILVER} stroke-width="1.5" />
      <text x="567" y="34.5" fill="#c3c8c9" font-family="Helvetica, Arial, sans-serif" font-size="8.6" textLength="38">COLOUR</text>
      <text x="589" y="16.5" fill="#c3c8c9" font-family="Helvetica, Arial, sans-serif" font-size="7.2" textLength="11.5">ON</text>
      <circle cx="608" cy="13.5" r="5" fill="#2a1013" stroke="#14171a" stroke-width="1" />
      <circle class="cpc-lamp" cx="608" cy="13.5" r="3.4" fill="#ef3d47" />
    </svg>
  );
}

/** Lettering raised in the case's own plastic, seen only by its edges. */
function Moulded(props: { text: string; x: number; y: number; size: number; width: number }) {
  return (
    <For each={[[-1, -0.9, '#f3efe3'], [1, 1, '#8f8a7b'], [0, 0, '#d0cabb']] as const}>
      {([dx, dy, fill]) => (
        <text
          x={props.x + dx} y={props.y + dy} fill={fill} font-size={`${props.size}`} font-style="italic"
          font-family="'Times New Roman', Times, serif" textLength={`${props.width}`} lengthAdjust="spacingAndGlyphs"
        >{props.text}</text>
      )}
    </For>
  );
}

/** What is moulded into each Plus's lid: the seams that cross it, the lamp and
 *  the names. The 464's straight seam is the edge of its cassette deck. */
const PLUS_LIDS = {
  '464': {
    seams: 'M286 0L247 74M418 0V74M670 0V74',
    lampX: 70,
    maker: { x: 58, width: 318 },
    model: { x: 456, width: 104 },
    plus: { x: 571, y: 46, width: 56 },
  },
  '6128': {
    seams: 'M352 0L309 74M418 0V74M667 0L672 74',
    lampX: 66,
    maker: { x: 50, width: 326 },
    model: { x: 466, width: 118 },
    plus: { x: 588, y: 33, width: 58 },
  },
} as const;

/** The foot of a Plus's lid, 744 by 74. The lid runs far up the case; only the
 *  part with the names is drawn, so not the 464's cassette window or keys. */
export function CpcPlusLid(props: { model: '464' | '6128' }) {
  const lid = () => PLUS_LIDS[props.model];
  return (
    <svg viewBox="0 0 744 74" role="img" aria-label={`AMSTRAD ${props.model} plus`}>
      <path d={lid().seams} transform="translate(1)" stroke="#f1ede0" stroke-width="1" fill="none" />
      <path d={lid().seams} stroke="#99937f" stroke-width="1" fill="none" />
      <Moulded text="AMSTRAD" x={lid().maker.x} y={62} size={72} width={lid().maker.width} />
      <Moulded text={props.model} x={lid().model.x} y={62} size={72} width={lid().model.width} />
      <Moulded text="plus" x={lid().plus.x} y={lid().plus.y} size={31} width={lid().plus.width} />
      <rect class="cpc-plus-lamp" x={lid().lampX} y="4" width="13" height="4" rx=".6" />
    </svg>
  );
}

/** The Plus's badge under the space bar, 66 by 35. */
export function CpcPlusBadge() {
  return (
    <svg viewBox="0 0 66 35" role="img" aria-label="AMSTRAD">
      <rect x=".5" y=".5" width="65" height="34" fill="#8d9aa3" stroke="#3b4146" stroke-width="1" />
      <path d="M44.5 1H56.5L42.5 34H30Z" fill="#d5304c" />
      <AmstradName x={3.5} baseline={30} width={59} colour="#f3f5f6" />
    </svg>
  );
}

/** The 6128's name plate, 245 by 25. */
export function Cpc6128Name() {
  return (
    <svg viewBox="0 0 245 25" role="img" aria-label="AMSTRAD 128k Colour Personal Computer">
      <rect x=".5" y=".5" width="244" height="24" rx="1" fill="#4a4e51" stroke="#25292c" stroke-width="1" />
      <AmstradName x={4} baseline={19.5} width={60} colour="#f4f4f0" />
      <text x="71" y="19" fill="#f4f4f0" font-family="'Arial Narrow', Helvetica, Arial, sans-serif" font-style="italic" font-weight="700" font-size="14.5" textLength="168" lengthAdjust="spacingAndGlyphs">128k Colour Personal Computer</text>
    </svg>
  );
}

/** The 6128's colour bars and power lamp, 72 by 25. */
export function Cpc6128Lamp() {
  return (
    <svg viewBox="0 0 72 25" role="img" aria-label="ON">
      <rect x=".5" y=".5" width="71" height="24" rx="1" fill="#34393c" stroke="#25292c" stroke-width="1" />
      <path d="M13 7H21L14 18H6Z" fill={RED} />
      <path d="M25 7H33L26 18H18Z" fill={GREEN} />
      <path d="M37 7H45L38 18H30Z" fill={BLUE} />
      <text x="56.5" y="12" fill="#e6e6e2" font-family="Helvetica, Arial, sans-serif" font-size="7.5" textLength="11">ON</text>
      <rect class="cpc-lamp" x="56" y="14" width="12" height="5" fill="#ef3d47" />
    </svg>
  );
}
