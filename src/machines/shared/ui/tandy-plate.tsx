/**
 * The nameplates on Radio Shack's machines, traced from photographs. They all
 * follow one pattern — maker, TRS-80, machine — until the Color Computer 3,
 * which says Tandy.
 */

import { Match, Switch, type JSX } from 'solid-js';

export type TandyPlateModel = 'model1' | 'model3' | 'coco2' | 'coco2b' | 'coco3';

/** Each plate's size in design units, from photographs measured in key pitches. */
export const TANDY_PLATE_SIZE: Readonly<Record<TandyPlateModel, { width: number; height: number }>> = {
  model1: { width: 242, height: 29 },
  model3: { width: 250, height: 30 },
  coco2: { width: 309, height: 31 },
  coco2b: { width: 254, height: 22 },
  coco3: { width: 254, height: 22 },
};

const SANS = 'Helvetica, Arial, sans-serif';

/** Radio Shack's own lettering: heavy, with a long S like an integral sign. */
function RadioShack(props: { x: number; y: number }) {
  return (
    <g transform={`translate(${props.x} ${props.y})`} fill="#f6f5f0">
      <text x="0" y="0" font-family="'Trebuchet MS', Verdana, sans-serif" font-size="14.5" font-weight="900" textLength="36" lengthAdjust="spacingAndGlyphs">Radio</text>
      <path d="M50 -11.5Q45.6 -13 45 -9L43.4 -1Q42.6 3 38.6 1.6" fill="none" stroke="#f6f5f0" stroke-width="2.7" stroke-linecap="square" />
      <text x="48.4" y="0" font-family="'Trebuchet MS', Verdana, sans-serif" font-size="14.5" font-weight="900" textLength="34" lengthAdjust="spacingAndGlyphs">hack</text>
    </g>
  );
}

function Line(props: { y: number; width: number; children: JSX.Element; x: number }) {
  return (
    <text
      x={props.x} y={props.y} text-anchor="middle" fill="#f1f0ea" font-family={SANS}
      font-size="8.6" font-weight="700" textLength={props.width} lengthAdjust="spacingAndGlyphs"
    >
      {props.children}
    </text>
  );
}

/** Three cells: the maker, TRS-80, and the machine on two lines. The Color
 *  Computer's plate is longer, with wider cells, and coloured in the middle. */
function ThreePart(props: { label: string; plate: string; cell: string; first: string; second: string; swatches?: boolean }) {
  const width = () => props.swatches ? 299 : 250;
  const cell = () => props.swatches ? 112 : 92;
  const last = () => width() - 4 - cell() / 2;
  return (
    <svg viewBox={`0 0 ${width()} 30`} role="img" aria-label={props.label}>
      <rect x=".4" y=".4" width={width() - 0.8} height="29.2" rx="1" fill={props.plate} stroke="#77776f" stroke-width=".8" />
      <rect x="4" y="4" width={cell()} height="22" rx="2.5" fill={props.cell} />
      <RadioShack x={cell() / 2 - 37} y={19.6} />
      <text
        x={width() / 2} y={props.swatches ? 13.4 : 18.6} text-anchor="middle" fill="#24252a" font-family={SANS}
        font-size={props.swatches ? '11' : '12.5'} font-weight="700" textLength={props.swatches ? 44 : 46} lengthAdjust="spacingAndGlyphs"
      >
        TRS-80
      </text>
      {props.swatches && <>
        <rect x="120.5" y="17" width="17" height="8.5" rx="1.5" fill="#e6424e" />
        <rect x="141" y="17" width="17" height="8.5" rx="1.5" fill="#22a94c" />
        <rect x="161.5" y="17" width="17" height="8.5" rx="1.5" fill="#28a9e0" />
      </>}
      <rect x={width() - 4 - cell()} y="4" width={cell()} height="22" rx="2.5" fill={props.cell} />
      <Line x={last()} y={13.4} width={props.first.length > 9 ? 80 : 40}>{props.first}</Line>
      <Line x={last()} y={23} width={props.second.length > 9 ? 80 : 40}>{props.second}</Line>
    </svg>
  );
}

/** Tandy's own name and the three slanted stripes, then the machine. */
function TandyStripes(props: { label: string; children: JSX.Element }) {
  return (
    <svg viewBox="0 0 250 22" role="img" aria-label={props.label}>
      <rect width="250" height="22" rx="1" fill="#17181b" />
      <text x="18" y="15.6" fill="#f3f2ee" font-family={SANS} font-size="13" font-weight="700" textLength="56" lengthAdjust="spacingAndGlyphs">TANDY</text>
      <path d="M81 19L89 3H96L88 19Z" fill="#d8392c" />
      <path d="M92 19L100 3H107L99 19Z" fill="#2fa84f" />
      <path d="M103 19L111 3H118L110 19Z" fill="#4f8fe0" />
      <g text-anchor="middle" fill="#f3f2ee" font-family={SANS} font-weight="700">{props.children}</g>
    </svg>
  );
}

export function TandyPlate(props: { model: TandyPlateModel }) {
  return (
    <Switch>
      <Match when={props.model === 'model1'}>
        <ThreePart label="Radio Shack TRS-80 Microcomputer System" plate="#c9c9c4" cell="#1b1b1c" first="MICROCOMPUTER" second="SYSTEM" />
      </Match>
      <Match when={props.model === 'model3'}>
        <ThreePart label="Radio Shack TRS-80 Model III Microcomputer" plate="#d8d5cb" cell="#1b1b1c" first="MODEL III" second="MICROCOMPUTER" />
      </Match>
      <Match when={props.model === 'coco2'}>
        <ThreePart label="Radio Shack TRS-80 Color Computer 2" plate="#e6f0ee" cell="#17202c" first="COLOR" second="COMPUTER 2" swatches />
      </Match>
      <Match when={props.model === 'coco2b'}>
        <TandyStripes label="Tandy 64K Color Computer 2">
          <text x="181" y="14.6" font-size="7.6" textLength="118" lengthAdjust="spacingAndGlyphs">64K COLOR COMPUTER 2</text>
        </TandyStripes>
      </Match>
      <Match when={props.model === 'coco3'}>
        <TandyStripes label="Tandy 128K Color Computer 3">
          <text x="180" y="9.4" font-size="7.4" textLength="26" lengthAdjust="spacingAndGlyphs">128K</text>
          <text x="180" y="17.8" font-size="8" textLength="112" lengthAdjust="spacingAndGlyphs">COLOR COMPUTER 3</text>
        </TandyStripes>
      </Match>
    </Switch>
  );
}
