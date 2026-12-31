/**
 * Skeuomorphic Amstrad NC100, NC150 and NC200 keyboards. The NC100's: the charcoal
 * keys with their four coloured ones, and on the case above them the panel from
 * round the screen, the sounder's slots and the power button, which works. The
 * NC150's is the same case, lettered in French or Italian. The NC200's: the same
 * keys a shade darker, with a fifth coloured one, under the guide from its lid and the
 * hinge that carries its power button.
 */

import './keyboard.css';
import { For, Match, Show, Switch } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { activeNc100 } from '../active.ts';
import { currentLocale, currentModel } from '@/state/machine-state.ts';
import { ncLanguage, type NcLanguage } from '../../models.ts';
import { Nc100Panel, Nc100Speaker, Nc150Panel, Nc200Case } from './case-panel.tsx';
import { useNc100Keyboard, type Nc100KeyboardController } from './keyboard-common.tsx';
import type { Nc100KeyDef } from './layout.ts';
import {
  NC100_PANEL, NC100_POWER, NC100_SCENE, NC100_SPEAKER, NC100_WELL, NC150_PANEL, NC200_CASE, NC200_POWER,
  placeNc100Keys, placeNc150Keys, placeNc200Keys, type PlacedNc100Key,
} from './scene-geometry.ts';

const NC100_PLACED = placeNc100Keys();
const NC150_PLACED = { fr: placeNc150Keys('fr'), it: placeNc150Keys('it'), en: placeNc150Keys('en') } as const;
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
  lock: {
    line: 'M-5.6 -1.6V3.2C-5.6 8.6 5.6 8.6 5.6 3.2V-1.6ZM-4.6 -2V-4.2C-4.6 -8.4 4.6 -8.4 4.6 -4.2V-2',
    solid: 'M0 .2A1.4 1.4 0 0 1 .8 2.8L1.3 5.2H-1.3L-.8 2.8A1.4 1.4 0 0 1 0 .2Z',
  },
  key: {
    line: 'M9.2 0A3.4 3.4 0 1 1 2.4 0A3.4 3.4 0 1 1 9.2 0M2.5 -.9H-9V.9H2.5M-8 .9V3.2M-5 .9V3.2',
    solid: 'M7.2 -1.1A1.1 1.1 0 1 1 7.2 1.1A1.1 1.1 0 1 1 7.2 -1.1Z',
  },
  up: { line: 'M0 5.4V-2', solid: 'M-3.1 -1.2L0 -5.6L3.1 -1.2Z' },
  down: { line: 'M0 -5.4V2', solid: 'M-3.1 1.2L0 5.6L3.1 1.2Z' },
  left: { line: 'M5.4 0H-2', solid: 'M-1.2 -3.1L-5.6 0L-1.2 3.1Z' },
  right: { line: 'M-5.4 0H2', solid: 'M1.2 -3.1L5.6 0L1.2 3.1Z' },
};

function KeyArt(props: { art: Art }) {
  return (
    <svg class={`nc100-key__art nc100-key__art--${props.art}`} viewBox="-10 -10 20 20" aria-hidden="true">
      <path d={ART[props.art].line} fill="none" stroke="currentColor" stroke-width={props.art === 'key' ? 1.2 : 1.8} />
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
        key.narrow ? 'nc100-key--narrow' : '',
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
      <Show when={key.symbol}><span class="nc100-key__symbol">{key.symbol}</span></Show>
      <Show when={key.calc}>
        {(calc) => <span class="nc100-key__calc" classList={{ 'nc100-key__calc--small': calc().length > 1 }}>{calc()}</span>}
      </Show>
      <Show when={key.art}>{(art) => <KeyArt art={art()} />}</Show>
      <Show when={key.homing}><i class="nc100-key__homing" /></Show>
    </SceneKey>
  );
}

const pressPower = () => activeNc100()?.pressPower();

/** The case above an NC100's keys, or with a `language` an NC150's. */
function Nc100Top(props: { language?: NcLanguage }) {
  return (
    <>
      <Show
        when={props.language}
        fallback={<SceneElement box={NC100_PANEL} class="nc100-case-art"><Nc100Panel /></SceneElement>}
      >
        {(language) => <SceneElement box={NC150_PANEL} class="nc100-case-art"><Nc150Panel language={language()} /></SceneElement>}
      </Show>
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
  const isNc150 = () => currentModel() === 'nc150';
  const isNc200 = () => currentModel() === 'nc200';
  const language = () => ncLanguage('nc150', currentLocale());
  const placed = () => {
    if (isNc200()) return NC200_PLACED;
    if (!isNc150()) return NC100_PLACED;
    const spoken = language();
    return spoken === 'uk' ? NC150_PLACED.en : NC150_PLACED[spoken];
  };
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene
        width={NC100_SCENE.width}
        height={NC100_SCENE.height}
        unit={NC100_SCENE.unit}
        class={`nc100-keyboard ${isNc200() ? 'nc200-keyboard' : isNc150() ? 'nc150-keyboard' : ''}`}
        label={`Amstrad ${isNc200() ? 'NC200' : isNc150() ? 'NC150' : 'NC100'} keyboard`}
      >
        <Switch fallback={<Nc100Top />}>
          <Match when={isNc200()}><Nc200Top /></Match>
          <Match when={isNc150()}><Nc100Top language={language()} /></Match>
        </Switch>
        <CaseOpening boxes={NC100_WELL} />
        <For each={placed()}>
          {(placed) => <Nc100Key placed={placed} keyboard={keyboard} />}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
