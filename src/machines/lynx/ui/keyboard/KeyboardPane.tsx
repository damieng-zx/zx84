/**
 * Skeuomorphic Camputers Lynx keyboard: the CAMPUTERS LYNX badge, the stepped
 * key deck and the space bar in the case front. The 48K, 96K and 128K share
 * all of it, so nothing here varies by model.
 */

import './keyboard.css';
import { For, Show } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { useLynxKeyboard } from './keyboard-common.tsx';
import type { LynxKeyboardController } from './keyboard-common.tsx';
import {
  LYNX_BADGE,
  LYNX_SCENE,
  LYNX_WELLS,
  placeLynxKeys,
  type PlacedLynxKey,
} from './scene-geometry.ts';

/** The five squares on the badge, as `[colour, x, y, width, height]`. */
const BADGE_TILES: readonly (readonly [string, number, number, number, number])[] = [
  ['#df2f4e', 140.5, 30.5, 14, 13.5],
  ['#f6b63c', 152.5, 16, 14.5, 13],
  ['#f07a72', 170.5, 13, 15, 13.5],
  ['#3fa98c', 186.5, 22, 15, 14],
  ['#2a62c9', 155.5, 37, 27.5, 24],
];

/** The plate let into the case, 214 by 68. The A of CAMPUTERS is a peak in the
 *  line that crosses it. */
function LynxBadge() {
  return (
    <svg viewBox="0 0 214 68" role="img" aria-label="CAMPUTERS LYNX">
      <g fill="#f3f1ec">
        <text x="35" y="17" font-family="Optima, Candara, 'Gill Sans', sans-serif" font-size="15" textLength="11" lengthAdjust="spacingAndGlyphs">C</text>
        <text x="60" y="17" font-family="Optima, Candara, 'Gill Sans', sans-serif" font-size="15" textLength="68" lengthAdjust="spacingAndGlyphs">MPUTERS</text>
        <text x="14" y="55" font-family="Rockwell, 'Roboto Slab', Georgia, serif" font-size="45" textLength="126" lengthAdjust="spacingAndGlyphs">LYNX</text>
      </g>
      <path d="M0 19H46L52 7L58.5 25L61 19H150" fill="none" stroke="#f3f1ec" stroke-width="1.2" />
      <For each={BADGE_TILES}>
        {([colour, x, y, width, height]) => <rect x={x} y={y} width={width} height={height} rx="2.5" fill={colour} stroke="#f3f1ec" stroke-width="1.6" />}
      </For>
    </svg>
  );
}

function LynxKey(props: { placed: PlacedLynxKey; keyboard: LynxKeyboardController }) {
  const key = props.placed.key;
  const lines = () => key.main.split('\n');
  return (
    <SceneKey
      box={props.placed.box}
      sculpted="deep"
      class={[
        'lynx-key',
        `lynx-key--${key.region}`,
        `lynx-key--${key.id}`,
        key.shift ? 'lynx-key--shifted' : '',
      ].filter(Boolean).join(' ')}
      pressed={props.keyboard.isDown(key.id, key.cell)}
      label={key.main.replace('\n', ' ') || 'SPACE'}
      onDown={() => props.keyboard.onDown(key.id, key.cell)}
      onUp={() => props.keyboard.onUp(key.id, key.cell)}
    >
      <Show when={key.shift}>
        <span class="lynx-key__shift">{key.shift}</span>
      </Show>
      <span class="lynx-key__main">
        <For each={lines()}>{(line) => <span>{line}</span>}</For>
      </span>
    </SceneKey>
  );
}

export function KeyboardPane() {
  const keyboard = useLynxKeyboard();
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene
        width={LYNX_SCENE.width}
        height={LYNX_SCENE.height}
        unit={LYNX_SCENE.unit}
        class="lynx-keyboard"
        label="Camputers Lynx keyboard"
      >
        <SceneElement box={LYNX_BADGE} class="lynx-badge">
          <LynxBadge />
        </SceneElement>
        <CaseOpening boxes={LYNX_WELLS} />
        <For each={placeLynxKeys()}>
          {(placed) => <LynxKey placed={placed} keyboard={keyboard} />}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
