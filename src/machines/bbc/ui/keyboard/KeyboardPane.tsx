/**
 * Skeuomorphic BBC Micro keyboard: the acrylic strip over the speaker and the
 * function key overlay, the red function keys and the main QWERTY deck, filling
 * the pane's width.
 */

import { For, Show } from 'solid-js';
import { BbcStrip } from './BbcStrip.tsx';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import { resetMachine } from '@/shell/lifecycle.ts';
import { useBbcKeyboard } from './keyboard-common.tsx';
import type { BbcKeyboardController, BbcLed } from './keyboard-common.tsx';
import { BBC_LED_BOX, BBC_SCENE, BBC_STRIP, placeBbcKeys, type PlacedBbcKey } from './scene-geometry.ts';

const LEDS: readonly { id: BbcLed; label: string }[] = [
  { id: 'motor', label: 'cassette motor' },
  { id: 'caps', label: 'caps lock' },
  { id: 'shift', label: 'shift lock' },
];

/** The three indicator lamps beside the space bar. */
function BbcLeds(props: { keyboard: BbcKeyboardController }) {
  return (
    <SceneElement box={BBC_LED_BOX} class="bbc-leds">
      <For each={LEDS}>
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

function BbcKey(props: { placed: PlacedBbcKey; keyboard: BbcKeyboardController }) {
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
        <Show when={key.region !== 'function'} fallback={<FunctionLegend figure={key.main.slice(1)} />}>
          <For each={lines()}>{(line) => <span>{line}</span>}</For>
        </Show>
      </span>
    </SceneKey>
  );
}

export function KeyboardPane() {
  const keyboard = useBbcKeyboard();
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene
        width={BBC_SCENE.width}
        height={BBC_SCENE.height}
        unit={1}
        fill
        class="bbc-keyboard"
        surround={{
          // The deck's own margin leaves a sliver of case below the strip.
          top: BBC_STRIP.height - 8,
          trim: (
            <SceneElement box={{ x: 0, y: 0, width: BBC_SCENE.width, height: BBC_STRIP.height }} class="bbc-strip">
              <BbcStrip />
            </SceneElement>
          ),
        }}
        label="BBC Micro keyboard"
      >
        <CaseOpening boxes={openingsFor(placeBbcKeys().map((placed) => placed.box))} />
        <For each={placeBbcKeys()}>
          {(placed) => <BbcKey placed={placed} keyboard={keyboard} />}
        </For>
        <BbcLeds keyboard={keyboard} />
      </KeyboardScene>
    </Pane>
  );
}
