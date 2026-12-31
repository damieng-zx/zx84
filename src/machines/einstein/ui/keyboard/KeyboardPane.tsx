/**
 * Skeuomorphic UK Tatung Einstein keyboards: the key deck alone, without the
 * case top that carried the drive bezel and badge.
 */

import './keyboard.css';
import { For, Match, Show, Switch } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import { currentModel } from '@/state/machine-state.ts';
import { useEinsteinKeyboard } from './keyboard-common.tsx';
import type { EinsteinKeyboardController } from './keyboard-common.tsx';
import {
  E256_CURSOR_WELL,
  E256_FUNCTION_LEGENDS,
  E256_FUNCTION_STRIP,
  E256_SCENE,
  TC01_SCENE,
  placeE256Keys,
  placeTc01Keys,
  type PlacedEinsteinKey,
} from './scene-geometry.ts';

function EinsteinKey(props: {
  placed: PlacedEinsteinKey;
  keyboard: EinsteinKeyboardController;
  prefix: string;
  /** Caps with a lamp moulded into them; it travels with the cap. */
  lamp?: () => boolean;
}) {
  const key = props.placed.key;
  const lines = () => key.main.split('\n');
  const isWord = key.main.length > 1;
  return (
    <SceneKey
      box={props.placed.box}
      sculpted="deep"
      hitClip={props.placed.hitClip}
      class={[
        `${props.prefix}-key`,
        `${props.prefix}-key--${key.tone}`,
        `${props.prefix}-key--${key.region}`,
        `${props.prefix}-key--${key.id}`,
        key.shift ? `${props.prefix}-key--shifted` : '',
        isWord ? `${props.prefix}-key--word` : '',
      ].filter(Boolean).join(' ')}
      pressed={props.keyboard.isDown(key.chord)}
      label={key.main.replace('\n', ' ') || 'SPACE'}
      onDown={() => props.keyboard.onDown(key.chord)}
      onUp={() => props.keyboard.onUp(key.chord)}
    >
      <Show when={props.lamp}>
        <i class={`${props.prefix}-key__lamp`} classList={{ lit: props.lamp?.() }} />
      </Show>
      <Show when={key.shift}>
        <span class={`${props.prefix}-key__shift`}>{key.shift}</span>
      </Show>
      <span class={`${props.prefix}-key__main`}>
        <For each={lines()}>{(line) => <span>{line}</span>}</For>
      </span>
    </SceneKey>
  );
}

/** The white label at the bottom left of the TC-01's case. */
function EinsteinLabel() {
  return (
    <svg viewBox="0 0 118 22.5" role="img" aria-label="TATUNG Einstein">
      <defs>
        <linearGradient id="einstein-metal" x2="1" y2=".25">
          <stop offset="0" stop-color="#c9c9c7" /><stop offset=".35" stop-color="#e9e9e7" />
          <stop offset=".6" stop-color="#cfcfcd" /><stop offset="1" stop-color="#dededc" />
        </linearGradient>
      </defs>
      <rect x=".4" y=".4" width="117.2" height="21.7" rx="1.8" fill="url(#einstein-metal)" stroke="#77777a" stroke-width=".7" />
      {/* Neither i has a dot: the second carries a leaf instead. */}
      <text x="20" y="20" fill="#17171a" font-family="'Bodoni MT', Didot, 'Century Schoolbook', Georgia, serif" font-size="25" font-weight="700" textLength="78" lengthAdjust="spacingAndGlyphs">Eınsteın</text>
      <text x="42.5" y="5.6" fill="#17171a" font-family="Helvetica, Arial, sans-serif" font-size="4.6" font-weight="700" textLength="18.5" lengthAdjust="spacingAndGlyphs">TATUNG</text>
      <path d="M82.4 6.8C82.4 4.6 84.4 3.6 86.8 2.4C88 4.8 86.6 7.2 82.4 6.8Z" fill="#3f9c86" />
      <path d="M82.4 6.8C83.6 5 85.4 4.8 87.2 4.6C86.6 6.8 84.8 7.4 82.4 6.8Z" fill="#274c80" />
    </svg>
  );
}

function Tc01Keyboard() {
  const keyboard = useEinsteinKeyboard();
  return (
    <KeyboardScene
      width={TC01_SCENE.width}
      height={TC01_SCENE.height}
      unit={TC01_SCENE.unit}
      class="tc01-keyboard"
      label="Tatung Einstein TC-01 keyboard"
    >
      <SceneElement box={{ x: 14, y: 212, width: 118, height: 22.5 }} class="case-plate">
        <EinsteinLabel />
      </SceneElement>
      <CaseOpening boxes={openingsFor(placeTc01Keys().map((placed) => placed.box))} />
      <For each={placeTc01Keys()}>
        {(placed) => (
          <EinsteinKey placed={placed} keyboard={keyboard} prefix="tc01" />
        )}
      </For>
    </KeyboardScene>
  );
}

function E256Keyboard() {
  const keyboard = useEinsteinKeyboard();
  return (
    <KeyboardScene
      width={E256_SCENE.width}
      height={E256_SCENE.height}
      unit={E256_SCENE.unit}
      class="e256-keyboard"
      label="Tatung Einstein 256 keyboard"
    >
      {/* The printed card above the function keys, under its clear holder. */}
      <SceneElement box={E256_FUNCTION_STRIP} class="e256-legend-card">
        <For each={E256_FUNCTION_LEGENDS}>
          {([upper, lower]) => (
            <span class="e256-legend-cell">
              <span>{upper}</span>
              <span>{lower}</span>
            </span>
          )}
        </For>
      </SceneElement>
      <CaseOpening
        boxes={[
          ...openingsFor(placeE256Keys()
            .filter((placed) => placed.key.region !== 'cursor')
            .map((placed) => placed.box)),
          E256_CURSOR_WELL,
        ]}
      />
      <For each={placeE256Keys()}>
        {(placed) => (
          <EinsteinKey
            placed={placed}
            keyboard={keyboard}
            prefix="e256"
            lamp={placed.key.id === 'alpha-lock' ? keyboard.alphaLock : undefined}
          />
        )}
      </For>
    </KeyboardScene>
  );
}

export function KeyboardPane() {
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <Switch fallback={<Tc01Keyboard />}>
        <Match when={currentModel() === 'einstein-256'}>
          <E256Keyboard />
        </Match>
      </Switch>
    </Pane>
  );
}
