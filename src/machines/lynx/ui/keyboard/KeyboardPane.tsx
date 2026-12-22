/**
 * Skeuomorphic Camputers Lynx keyboard: the CAMPUTERS LYNX badge, the stepped
 * key deck and the space bar in the case front. The 48K, 96K and 128K share
 * all of it, so nothing here varies by model.
 */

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

/** The five squares on the badge, as `[colour, x, y, size]`. */
const BADGE_TILES: readonly (readonly [string, number, number, number])[] = [
  ['#e2213c', 131, 43, 16], ['#f3c42c', 145, 22, 16], ['#f08a2c', 168, 19, 16],
  ['#21a583', 188, 34, 16], ['#1c62c8', 151, 53, 33],
];

/** CAMPUTERS over LYNX, with the rule between them jumping to make the A. */
function LynxBadge() {
  return (
    <svg viewBox="0 0 214 96" preserveAspectRatio="none" role="img" aria-label="CAMPUTERS LYNX">
      <g fill="#f3f1ec">
        <text x="16" y="40" font-family="'Arial Narrow', 'Roboto Condensed', Helvetica, Arial, sans-serif" font-size="21" font-weight="700" textLength="9.5" lengthAdjust="spacingAndGlyphs">C</text>
        <text x="40" y="40" font-family="'Arial Narrow', 'Roboto Condensed', Helvetica, Arial, sans-serif" font-size="21" font-weight="700" textLength="75" lengthAdjust="spacingAndGlyphs">MPUTERS</text>
        <text x="4" y="82" font-family="Rockwell, 'Roboto Slab', Georgia, serif" font-size="44" font-weight="700" textLength="113" lengthAdjust="spacingAndGlyphs">LYNX</text>
      </g>
      <path d="M0 45H22L30.5 23L40.5 52L45 45H129M205 45H214" fill="none" stroke="#f3f1ec" stroke-width="2.4" />
      <For each={BADGE_TILES}>
        {([colour, x, y, size]) => <rect x={x} y={y} width={size} height={size} rx="1.5" fill={colour} stroke="#f3f1ec" stroke-width="2" />}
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
      sculpted="tall"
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
