/**
 * The nameplates on Radio Shack's machines, traced from photographs. They all
 * follow one pattern — maker, TRS-80, machine — until the Color Computer 3,
 * which says Tandy.
 */

import { Match, Switch, type JSX } from 'solid-js';

export type TandyPlateModel = 'model1' | 'model3' | 'coco2' | 'coco3';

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

/** Three cells: the maker, TRS-80, and the machine on two lines. */
function ThreePart(props: { label: string; plate: string; cell: string; first: string; second: string; swatches?: boolean }) {
  return (
    <svg viewBox="0 0 250 30" role="img" aria-label={props.label}>
      <rect x=".4" y=".4" width="249.2" height="29.2" rx="1" fill={props.plate} stroke="#77776f" stroke-width=".8" />
      <rect x="4" y="4" width="92" height="22" rx="2.5" fill={props.cell} />
      <RadioShack x={9} y={19.6} />
      <text
        x="125" y={props.swatches ? 13.4 : 18.6} text-anchor="middle" fill="#24252a" font-family={SANS}
        font-size={props.swatches ? '11' : '12.5'} font-weight="700" textLength={props.swatches ? 42 : 46} lengthAdjust="spacingAndGlyphs"
      >
        TRS-80
      </text>
      {props.swatches && <>
        <rect x="101" y="17" width="13" height="8" rx="1.5" fill="#e6424e" />
        <rect x="118.5" y="17" width="13" height="8" rx="1.5" fill="#22a94c" />
        <rect x="136" y="17" width="13" height="8" rx="1.5" fill="#28a9e0" />
      </>}
      <rect x="154" y="4" width="92" height="22" rx="2.5" fill={props.cell} />
      <Line x={200} y={13.4} width={props.first.length > 9 ? 80 : 40}>{props.first}</Line>
      <Line x={200} y={23} width={props.second.length > 9 ? 80 : 40}>{props.second}</Line>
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
      <Match when={props.model === 'coco3'}>
        <svg viewBox="0 0 250 22" role="img" aria-label="Tandy 128K Color Computer 3">
          <rect width="250" height="22" rx="1" fill="#17181b" />
          <text x="18" y="15.6" fill="#f3f2ee" font-family={SANS} font-size="13" font-weight="700" textLength="56" lengthAdjust="spacingAndGlyphs">TANDY</text>
          <path d="M81 19L89 3H96L88 19Z" fill="#d8392c" />
          <path d="M92 19L100 3H107L99 19Z" fill="#2fa84f" />
          <path d="M103 19L111 3H118L110 19Z" fill="#2f86d0" />
          <text x="180" y="9.4" text-anchor="middle" fill="#f3f2ee" font-family={SANS} font-size="7.4" font-weight="700" textLength="26" lengthAdjust="spacingAndGlyphs">128K</text>
          <text x="180" y="17.8" text-anchor="middle" fill="#f3f2ee" font-family={SANS} font-size="8" font-weight="700" textLength="112" lengthAdjust="spacingAndGlyphs">COLOR COMPUTER 3</text>
        </svg>
      </Match>
    </Switch>
  );
}
