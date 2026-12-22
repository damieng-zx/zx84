/**
 * Skeuomorphic Apple II keyboards: the ][/][+'s dark caps on the beige case,
 * the //e's grey caps, and the //c's light caps with its top strip of switches.
 */

import { For, Index, Match, Show, Switch } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import { currentModel } from '@/state/machine-state.ts';
import { Apple2Badge, Apple2cApple, Apple2cName, Apple2eBadge } from './AppleBadge.tsx';
import { useApple2Keyboard, type Apple2KeyboardController } from './keyboard-common.tsx';
import { apple2KeyboardVariant, apple2Keys, type Apple2KeyboardVariant } from './layout.ts';
import {
  APPLE2_POWER_LAMP,
  APPLE2C_LAMPS,
  APPLE2C_SWITCHES,
  APPLE2E_POWER_LAMP,
  apple2Scene,
  placeApple2Keys,
  type PlacedApple2Key,
} from './scene-geometry.ts';

const LABELS: Record<Apple2KeyboardVariant, string> = {
  apple2: 'Apple ][ keyboard',
  apple2e: 'Apple //e keyboard',
  apple2c: 'Apple //c keyboard',
};

/** The Apple keys' logo: outlined on Open-Apple, filled on Solid-Apple. */
function AppleLogo(props: { solid: boolean }) {
  return (
    <svg class="a2-key__logo" viewBox="0 0 20 24" aria-hidden="true">
      <path
        d="M10 7.2C8.3 5.9 5.4 5.7 3.7 7.6 1.6 10 2 14.8 4.3 18.6c1.3 2.1 2.7 3.6 4.3 3.2.8-.2 1.1-.6 1.4-.6s.6.4 1.4.6c1.6.4 3-1.1 4.3-3.2.9-1.4 1.5-2.7 1.8-3.8-1.9-.9-3-2.6-3-4.6 0-1.6.8-3 2-3.8-1.6-1.9-4.6-1.6-6.5-.2z"
        fill={props.solid ? 'currentColor' : 'none'}
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linejoin="round"
      />
      <path
        d="M10 6.2c0-2.2 1.6-4.4 4-5 .2 2.4-1.6 4.6-4 5z"
        fill={props.solid ? 'currentColor' : 'none'}
        stroke="currentColor"
        stroke-width="1.2"
        stroke-linejoin="round"
      />
    </svg>
  );
}

/** `deep` for the long-sided caps of the ][ and ][+; the later ones are lower. */
function Apple2Key(props: { placed: PlacedApple2Key; keyboard: Apple2KeyboardController; deep: boolean }) {
  const key = props.placed.key;
  const lines = key.main.split('\n');
  return (
    <SceneKey
      box={props.placed.box}
      sculpted={props.deep ? 'deep' : 'tall'}
      class={[
        'a2-key',
        `a2-key--${key.region}`,
        `a2-key--${key.id}`,
        key.shift ? 'a2-key--shifted' : '',
        key.aux ? 'a2-key--aux' : '',
      ].filter(Boolean).join(' ')}
      pressed={props.keyboard.isDown(key)}
      label={key.main.replace('\n', ' ') || 'SPACE'}
      onDown={() => props.keyboard.onDown(key)}
      onUp={() => props.keyboard.onUp(key)}
    >
      <Switch>
        <Match when={key.region === 'apple'}>
          <AppleLogo solid={key.action === 'solid-apple'} />
        </Match>
        <Match when={key.region !== 'space'}>
          <span class="a2-key__legend">
            <Show when={key.shift}>
              <span class="a2-key__shift">{key.shift}</span>
            </Show>
            <Index each={lines}>{(line) => <span class="a2-key__main">{line()}</span>}</Index>
            <Show when={key.aux}>
              <span class="a2-key__aux">{key.aux}</span>
            </Show>
          </span>
        </Match>
      </Switch>
    </SceneKey>
  );
}

export function KeyboardPane() {
  const variant = () => apple2KeyboardVariant(currentModel());
  const keyboard = useApple2Keyboard(variant, () => apple2Keys(variant()));
  const scene = () => apple2Scene(variant());
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene
        width={scene().width}
        height={scene().height}
        unit={scene().unit}
        class={`a2-keyboard a2-keyboard--${variant()}`}
        surround={{
          top: variant() === 'apple2c' ? 30 : 40,
          trim: (
            <Switch>
              <Match when={variant() === 'apple2'}>
                <SceneElement box={{ x: 20, y: 10, width: 150, height: 30 }} class="case-plate">
                  <Apple2Badge plus={currentModel() === 'apple2-plus'} />
                </SceneElement>
              </Match>
              <Match when={variant() === 'apple2e'}>
                <SceneElement box={{ x: 20, y: 10, width: 172, height: 30 }} class="case-plate">
                  <Apple2eBadge />
                </SceneElement>
              </Match>
              <Match when={variant() === 'apple2c'}>
                <SceneElement box={{ x: 16, y: 7, width: 20, height: 24 }} class="case-plate"><Apple2cApple /></SceneElement>
                <SceneElement box={{ x: scene().width - 44, y: 11, width: 27, height: 16 }} class="case-plate"><Apple2cName /></SceneElement>
              </Match>
            </Switch>
          ),
        }}
        label={LABELS[variant()]}
      >
        <Switch>
          <Match when={variant() === 'apple2'}>
            <SceneElement box={APPLE2_POWER_LAMP} class="a2-lamp a2-lamp--lens">
              <span>POWER</span>
            </SceneElement>
          </Match>
          <Match when={variant() === 'apple2e'}>
            <SceneElement box={APPLE2E_POWER_LAMP} class="a2-lamp a2-lamp--lens" />
          </Match>
          <Match when={variant() === 'apple2c'}>
            <For each={APPLE2C_SWITCHES}>
              {(item) => (
                <SceneElement box={item.box} class="a2-switch">
                  <span>{item.label}</span>
                </SceneElement>
              )}
            </For>
            <For each={APPLE2C_LAMPS}>
              {(item) => (
                <SceneElement box={item.box} class={`a2-led a2-led--${item.kind}`}>
                  <span>{item.label}</span>
                </SceneElement>
              )}
            </For>
          </Match>
        </Switch>

        <CaseOpening boxes={openingsFor(placeApple2Keys(variant()).map((placed) => placed.box))} />
        <For each={placeApple2Keys(variant())}>
          {(placed) => <Apple2Key placed={placed} keyboard={keyboard} deep={variant() === 'apple2'} />}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
