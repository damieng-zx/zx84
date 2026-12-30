/**
 * What the keyboards of the BBC Micros and the Masters have in common: a keycap,
 * and a row of lamps with their names.
 */

import { For, Show } from 'solid-js';
import { SceneElement, SceneKey, type SceneBox } from '@/ui/components/KeyboardScene.tsx';
import { resetMachine } from '@/shell/lifecycle.ts';
import type { BbcKeyboardController, BbcLed } from './keyboard-common.tsx';
import type { PlacedBbcKey } from './scene-geometry.ts';

export interface BbcLamp { readonly id: BbcLed; readonly label: string }

/** The indicator lamps, each with its name in two lines. */
export function BbcLeds(props: {
  keyboard: BbcKeyboardController; lamps: readonly BbcLamp[]; box: SceneBox; class?: string;
}) {
  return (
    <SceneElement box={props.box} class={`bbc-leds${props.class ? ` ${props.class}` : ''}`}>
      <For each={props.lamps}>
        {(led) => (
          <span class="bbc-led">
            <For each={led.label.split(' ')}>{(line) => <span>{line}</span>}</For>
            <i classList={{ 'bbc-led--on': props.keyboard.ledOn(led.id) }} />
          </span>
        )}
      </For>
    </SceneElement>
  );
}

/**
 * A function key's legend, traced from photographs of the caps: an engraved
 * slanted f (the keycap font has none), and beside its foot an upright figure a
 * little over half as tall. The f is in the scene's own units, standing on 0.
 */
function FunctionLegend(props: { figure: string }) {
  return (
    <span class="bbc-fn">
      <svg viewBox="-.6 -9 6.3 9" aria-hidden="true">
        <path d="M0-.55L1.9-6.1C2.4-7.6 3.1-8.45 4.1-8.45C4.75-8.45 5.05-8 5.1-7.4M.15-5H3.35" />
      </svg>
      {props.figure}
    </span>
  );
}

/** The Compact's CODE key: two squares, one above the other. */
function CodeLegend() {
  return (
    <svg class="bbc-code" viewBox="0 0 9 21" aria-hidden="true"><path d="M1 1H8V8.5H1ZM1 12.5H8V20H1Z" /></svg>
  );
}

export function BbcKey(props: { placed: PlacedBbcKey; keyboard: BbcKeyboardController }) {
  const key = props.placed.key;
  const lines = () => key.main.split('\n');
  const isWord = key.main.length > 1;
  return (
    <SceneKey
      box={props.placed.box}
      sculpted="deep"
      class={[
        'bbc-key',
        key.region ? `bbc-key--${key.region}` : '',
        key.shift ? 'bbc-key--shifted' : '',
        isWord ? 'bbc-key--word' : (key.shift ? '' : 'bbc-key--single'),
        key.id === 'space' ? 'bbc-key--space' : '',
      ].filter(Boolean).join(' ')}
      pressed={props.keyboard.isDown(key)}
      label={key.id === 'space' ? 'SPACE' : key.main.replace('\n', ' ')}
      onDown={() => {
        if (key.id === 'break') { resetMachine(); return; }
        props.keyboard.onDown(key);
      }}
      onUp={() => props.keyboard.onUp(key)}
    >
      <Show when={key.shift}>
        <span class="bbc-key__shift">{key.shift}</span>
      </Show>
      <span class="bbc-key__main">
        <Show when={key.region !== 'function' && key.id !== 'code'}
          fallback={key.id === 'code' ? <CodeLegend /> : <FunctionLegend figure={key.main.slice(1)} />}>
          <For each={lines()}>{(line) => <span>{line}</span>}</For>
        </Show>
      </span>
    </SceneKey>
  );
}
