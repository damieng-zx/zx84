/**
 * Skeuomorphic Apple II keyboards: the ][/][+'s dark caps on the beige case,
 * the //e's grey caps, and the //c's light caps with its top strip of switches.
 */

import '@/machines/shared/ui/apple-keyboard.css';
import { For, Index, Match, Show, Switch } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import { currentModel } from '@/state/machine-state.ts';
import { APPLE, Apple2Badge, Apple2cApple, Apple2cName, Apple2eBadge } from '@/machines/shared/ui/AppleBadge.tsx';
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
    <svg class="a2-key__logo" viewBox="-4 -4 98 113" aria-hidden="true">
      <path
        d={APPLE}
        fill={props.solid ? 'currentColor' : 'none'}
        stroke="currentColor"
        stroke-width={props.solid ? 0 : 6}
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
  // The //c's RESET leans, so it draws its own opening.
  const openings = () => openingsFor(placeApple2Keys(variant())
    .filter((placed) => variant() !== 'apple2c' || placed.key.id !== 'reset')
    .map((placed) => placed.box));
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene
        width={scene().width}
        height={scene().height}
        unit={scene().unit}
        class={`a2-keyboard a2-keyboard--${variant()}`}
        surround={{
          top: variant() === 'apple2c' ? 34 : variant() === 'apple2' ? 74 : 26,
          trim: (
            <Switch>
              <Match when={variant() === 'apple2'}>
                <SceneElement box={{ x: 154, y: 7, width: 220, height: 66 }} class="case-plate">
                  <Apple2Badge plus={currentModel() === 'apple2-plus'} />
                </SceneElement>
              </Match>
              <Match when={variant() === 'apple2e'}>
                <SceneElement box={{ x: 12, y: 9, width: 188, height: 53 }} class="case-plate">
                  <Apple2eBadge />
                </SceneElement>
              </Match>
              <Match when={variant() === 'apple2c'}>
                <SceneElement box={{ x: 24, y: 7, width: 25, height: 29 }} class="case-plate"><Apple2cApple /></SceneElement>
                <SceneElement box={{ x: 541, y: 17, width: 18, height: 13.7 }} class="case-plate"><Apple2cName /></SceneElement>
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

        <CaseOpening boxes={openings()} />
        <For each={placeApple2Keys(variant())}>
          {(placed) => <Apple2Key placed={placed} keyboard={keyboard} deep={variant() === 'apple2'} />}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
