/**
 * Skeuomorphic UK Tatung Einstein keyboards: the key deck alone, without the
 * case top that carried the drive bezel and badge.
 */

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
      sculpted="tall"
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
    <svg viewBox="0 0 104 20" role="img" aria-label="TATUNG Einstein">
      <rect x=".3" y=".3" width="103.4" height="19.4" fill="#fbfaf7" stroke="#8b8b88" stroke-width=".6" />
      <text x="52" y="16.4" text-anchor="middle" fill="#17171a" font-family="'Bodoni MT', Didot, 'Century Schoolbook', Georgia, serif" font-size="19" font-weight="700" textLength="70" lengthAdjust="spacingAndGlyphs">Einstein</text>
      <text x="37" y="4.8" fill="#17171a" font-family="Helvetica, Arial, sans-serif" font-size="3.6" font-weight="700" textLength="17">TATUNG</text>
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
      <SceneElement box={{ x: 14, y: 214, width: 104, height: 20 }} class="case-plate">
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
