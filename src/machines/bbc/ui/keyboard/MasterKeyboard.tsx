/**
 * The BBC Master 128's keyboard: cream case above and below a black panel. Above
 * the keys, the dark card under its clear cover with the Master's badge at the
 * left end, where the function key insert went; the speaker's slots; and the two
 * cartridge slots. The cover, the case and the panel run on to the edges of the
 * pane, and everything on them keeps its place over the keys.
 */

import { For } from 'solid-js';
import { CaseOpening, KeyboardScene, SceneElement } from '@/ui/components/KeyboardScene.tsx';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import { BbcKey, BbcLeds, type BbcLamp } from './BbcKey.tsx';
import { BbcOwl } from './BbcName.tsx';
import type { BbcKeyboardController } from './keyboard-common.tsx';
import {
  MASTER_BADGE_BOX, MASTER_CASE, MASTER_LED_BOX, MASTER_OWL_BOX, MASTER_SCENE, mu, placeMasterKeys,
} from './master-geometry.ts';

export const MASTER_LAMPS: readonly BbcLamp[] = [
  { id: 'power', label: 'POWER ON' },
  { id: 'caps', label: 'CAPS LOCK' },
  { id: 'shift', label: 'SHIFT LOCK' },
];

const SERIF = "'Goudy Old Style', 'Iowan Old Style', Garamond, Georgia, serif";
const { width: W } = MASTER_SCENE;
const { top: TOP } = MASTER_CASE;

/** The M like an open book, 22 units by 20. `ground` shows through its slots. */
function MasterM(props: { ground: string }) {
  return (
    <>
      <path d="M0 0L11 4L22 0V20H0Z" />
      <g fill={props.ground}>
        <path d="M5.7 8.6L8 9.2V20H5.7ZM16.3 8.6L14 9.2V20H16.3Z" />
        <path d="M1.4 .5L1.9 .7V20H1.4ZM20.6 .5L20.1 .7V20H20.6Z" />
        <path d="M10.85 4H11.15V20H10.85Z" />
        <path d="M8.9 9.4L9.25 9.5V20H8.9ZM13.1 9.4L12.75 9.5V20H13.1Z" />
      </g>
    </>
  );
}

/** The badge on the card: the M over five ruled lines. */
function CardBadge() {
  const lines = ['BRITISH', 'BROADCASTING', 'CORPORATION', 'MASTER SERIES', 'MICROCOMPUTER'];
  const widths = [17, 35, 29, 34, 39];
  return (
    <g transform={`translate(${mu(-0.08)} 0)`} fill="#dcdce0">
      <g transform="translate(-11 23)"><MasterM ground="#23262e" /></g>
      <For each={[0, 1, 2, 3, 4, 5]}>{(n) => <rect x="-21" y={43.2 + n * 5.6} width="42" height=".5" />}</For>
      <For each={lines}>
        {(line, n) => (
          <text
            x="0" y={47.9 + n() * 5.6} text-anchor="middle" font-family={SERIF} font-size="4.7" font-weight="700"
            textLength={widths[n()]} lengthAdjust="spacingAndGlyphs"
          >{line}</text>
        )}
      </For>
    </g>
  );
}

/** Ten slots over the speaker. */
function Speaker() {
  return (
    <For each={[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]}>
      {(n) => (<>
        <rect x={mu(13) + n * 8 + 0.8} y="6" width="4.6" height="66" rx="2" fill="#efe6d0" />
        <rect x={mu(13) + n * 8} y="6" width="4.4" height="66" rx="2" fill="#17150f" />
      </>)}
    </For>
  );
}

/** The two cartridge slots, one behind the other in their recess. */
function CartridgeSlots() {
  const x = mu(16.4);
  const width = 4.65 * 40;
  return (
    <g transform={`translate(${x} 0)`}>
      <path d={`M-9 0H${width + 9}L${width} 9V${TOP - 4}H0V9Z`} fill="#b7ab90" />
      <path d={`M-9 0L0 9V${TOP - 4}H-9Z`} fill="#978b70" />
      <For each={[11, 42]}>
        {(y) => (
          <g transform={`translate(4 ${y})`}>
            <rect width={width - 8} height="26" fill="#d2c7ac" />
            <rect width={width - 8} height="1.2" fill="#5a523f" />
            <rect y="1.2" width={width - 8} height="1" fill="#efe6d0" />
            <rect y="25" width={width - 8} height="1" fill="#8d8269" />
            <path d={`M0 0H3V7H0ZM${width - 8} 0H${width - 11}V7H${width - 8}Z`} fill="#8d8269" />
          </g>
        )}
      </For>
    </g>
  );
}

function CaseTop() {
  return (
    <>
      <div class="bbc-master-cover" />
      <svg viewBox={`0 0 ${W} ${TOP}`}>
        <CardBadge />
        <Speaker />
        <CartridgeSlots />
      </svg>
    </>
  );
}

export function MasterKeyboard(props: { keyboard: BbcKeyboardController }) {
  return (
    <KeyboardScene
      width={W}
      height={MASTER_SCENE.height}
      unit={1}
      fill
      class="bbc-keyboard bbc-keyboard--master"
      surround={{
        top: TOP,
        bottom: MASTER_CASE.bottom,
        trim: (<>
          <SceneElement box={{ x: 0, y: 0, width: W, height: TOP }} class="bbc-master-case">
            <CaseTop />
          </SceneElement>
          <SceneElement box={{ x: 0, y: TOP + MASTER_SCENE.height, width: W, height: MASTER_CASE.bottom }} class="bbc-master-case bbc-master-case--lip" />
        </>),
      }}
      label="BBC Master keyboard"
    >
      <CaseOpening boxes={openingsFor(placeMasterKeys().map((placed) => placed.box))} />
      <SceneElement box={MASTER_OWL_BOX} class="bbc-master-print">
        <svg viewBox="-1 -1 21 22.5"><BbcOwl pitch={1.57} /></svg>
      </SceneElement>
      <SceneElement box={MASTER_BADGE_BOX} class="bbc-master-print">
        <svg viewBox="0 0 126 48">
          <g transform="translate(47.4 0) scale(1.42)"><MasterM ground="#25231f" /></g>
          <For each={[28.4, 37.2, 46]}>{(y) => <rect y={y} width="126" height=".7" />}</For>
          <text x="63" y="35.4" text-anchor="middle" font-family={SERIF} font-size="6.9" font-weight="700" textLength="123" lengthAdjust="spacingAndGlyphs">BRITISH BROADCASTING CORPORATION</text>
          <text x="63" y="44.2" text-anchor="middle" font-family={SERIF} font-size="6.9" font-weight="700" textLength="104" lengthAdjust="spacingAndGlyphs">MASTER SERIES MICROCOMPUTER</text>
        </svg>
      </SceneElement>
      <For each={placeMasterKeys()}>
        {(placed) => <BbcKey placed={placed} keyboard={props.keyboard} />}
      </For>
      <BbcLeds keyboard={props.keyboard} lamps={MASTER_LAMPS} box={MASTER_LED_BOX} class="bbc-leds--master" />
    </KeyboardScene>
  );
}
