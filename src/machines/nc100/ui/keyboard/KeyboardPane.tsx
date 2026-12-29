/**
 * Skeuomorphic Amstrad NC100 and NC200 keyboards. The NC100's: the charcoal keys with their four
 * coloured ones, and on the case above them the panel from round the screen, the
 * sounder's slots and the power button, which works. The NC200's: the same keys
 * a shade darker, with a fifth coloured one, under the guide from its lid and the
 * hinge that carries its power button.
 */

import { For, Show } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { activeNc100 } from '../active.ts';
import { currentModel } from '@/state/machine-state.ts';
import { Nc100Panel, Nc100Speaker, Nc200Case } from './case-panel.tsx';
import { useNc100Keyboard, type Nc100KeyboardController } from './keyboard-common.tsx';
import type { Nc100KeyDef } from './layout.ts';
import {
  NC100_PANEL, NC100_POWER, NC100_SCENE, NC100_SPEAKER, NC100_WELL, NC200_CASE, NC200_POWER,
  placeNc100Keys, placeNc200Keys, type PlacedNc100Key,
} from './scene-geometry.ts';

const NC100_PLACED = placeNc100Keys();
const NC200_PLACED = placeNc200Keys();

type Art = NonNullable<Nc100KeyDef['art']>;

/** The drawn symbols, in the keyboard's units, from the middle of each. */
const ART: Readonly<Record<Art, { readonly line?: string; readonly solid?: string }>> = {
  tab: {
    line: 'M-7.5 -5.3H5M9.5 -8.8V-1.8M7.5 5.3H-5M-9.5 1.8V8.8',
    solid: 'M4 -8.1L9 -5.3L4 -2.5ZM-4 2.5L-9 5.3L-4 8.1Z',
  },
  shift: { line: 'M0 -5.8L5.6 .9H3V5.8H-3V.9H-5.6Z' },
  return: { line: 'M6.2 -6.5V4H-3', solid: 'M-1.6 .7L-7.2 4L-1.6 7.3Z' },
  up: { line: 'M0 5.4V-2', solid: 'M-3.1 -1.2L0 -5.6L3.1 -1.2Z' },
  down: { line: 'M0 -5.4V2', solid: 'M-3.1 1.2L0 5.6L3.1 1.2Z' },
  left: { line: 'M5.4 0H-2', solid: 'M-1.2 -3.1L-5.6 0L-1.2 3.1Z' },
  right: { line: 'M-5.4 0H2', solid: 'M1.2 -3.1L5.6 0L1.2 3.1Z' },
};

function KeyArt(props: { art: Art }) {
  return (
    <svg class={`nc100-key__art nc100-key__art--${props.art}`} viewBox="-10 -10 20 20" aria-hidden="true">
      <path d={ART[props.art].line} fill="none" stroke="currentColor" stroke-width="1.8" />
      <path d={ART[props.art].solid} fill="currentColor" />
    </svg>
  );
}

function Nc100Key(props: { placed: PlacedNc100Key; keyboard: Nc100KeyboardController }) {
  const { key, box, hitClip } = props.placed;
  return (
    <SceneKey
      box={box}
      sculpted="tall"
      hitClip={hitClip}
      class={[
        'nc100-key',
        key.word ? 'nc100-key--word' : '',
        !key.word && key.legends.length === 1 ? 'nc100-key--letter' : '',
        key.colour ? `nc100-key--${key.colour}` : '',
        key.art ? `nc100-key--${key.art}` : '',
      ].filter(Boolean).join(' ')}
      pressed={props.keyboard.isDown(key)}
      label={key.label ?? key.legends.join(' ')}
      onDown={() => props.keyboard.onDown(key)}
      onUp={() => props.keyboard.onUp(key)}
    >
      <span class="nc100-key__legends">
        <For each={key.legends}>{(legend) => <span>{legend}</span>}</For>
      </span>
      <Show when={key.calc}>
        {(calc) => <span class="nc100-key__calc" classList={{ 'nc100-key__calc--small': calc().length > 1 }}>{calc()}</span>}
      </Show>
      <Show when={key.art}>{(art) => <KeyArt art={art()} />}</Show>
      <Show when={key.homing}><i class="nc100-key__homing" /></Show>
    </SceneKey>
  );
}

const pressPower = () => activeNc100()?.pressPower();

function Nc100Top() {
  return (
    <>
      <SceneElement box={NC100_PANEL} class="nc100-case-art"><Nc100Panel /></SceneElement>
      <SceneElement box={NC100_SPEAKER} class="nc100-case-art"><Nc100Speaker /></SceneElement>
      <SceneKey box={NC100_POWER} class="nc100-power" pressed={false} label="On/Off" onDown={pressPower} onUp={() => {}}>
        <svg viewBox="0 0 24 21" aria-hidden="true">
          <path d="M8.6 6.2A6 6 0 1 0 15.4 6.2M12 3.4V10" fill="none" stroke="#e4e3e8" stroke-width="1.7" stroke-linecap="round" />
        </svg>
      </SceneKey>
    </>
  );
}

function Nc200Top() {
  return (
    <>
      <SceneElement box={NC200_CASE} class="nc100-case-art"><Nc200Case /></SceneElement>
      <SceneKey box={NC200_POWER} class="nc200-power" pressed={false} label="On/Off" onDown={pressPower} onUp={() => {}}>
        <></>
      </SceneKey>
    </>
  );
}

export function KeyboardPane() {
  const keyboard = useNc100Keyboard();
  const isNc200 = () => currentModel() === 'nc200';
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene
        width={NC100_SCENE.width}
        height={NC100_SCENE.height}
        unit={NC100_SCENE.unit}
        class={isNc200() ? 'nc100-keyboard nc200-keyboard' : 'nc100-keyboard'}
        label={`Amstrad ${isNc200() ? 'NC200' : 'NC100'} keyboard`}
      >
        <Show when={isNc200()} fallback={<Nc100Top />}><Nc200Top /></Show>
        <CaseOpening boxes={NC100_WELL} />
        <For each={isNc200() ? NC200_PLACED : NC100_PLACED}>
          {(placed) => <Nc100Key placed={placed} keyboard={keyboard} />}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
