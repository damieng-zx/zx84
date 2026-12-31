/**
 * Skeuomorphic UK Amstrad CPC keyboards.
 */

import './keyboard.css';
import { For, Match, Show, Switch } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import { currentModel } from '@/state/machine-state.ts';
import { Cpc6128Lamp, Cpc6128Name, CpcPanel, CpcPlusBadge, CpcPlusLid } from './case-branding.tsx';
import { useCpcKeyboard } from './keyboard-common.tsx';
import {
  CPC464_SCENE,
  CPC664_SCENE,
  CPC6128_SCENE,
  placeCpc464Keys,
  placeCpc664Keys,
  placeCpc6128Keys,
} from './scene-geometry.ts';
import type { PlacedCpcKey } from './scene-geometry.ts';
import type { CpcKeyboardController } from './keyboard-common.tsx';
import {
  cpcKeyMain,
  cpcKeyShift,
  isCpc664BlueKey,
  type CpcKeyboardVariant,
} from './variants.ts';

/** The 664's cursor wedges carry open chevrons, where the 464 has arrows. */
const CHEVRON_TURN: Readonly<Record<string, number>> = {
  'cursor-up': 0, 'cursor-right': 90, 'cursor-down': 180, 'cursor-left': 270,
};

function Chevron(props: { turn: number }) {
  return (
    <svg class="cpc664-key__chevron" viewBox="-8 -8 16 16" aria-hidden="true">
      <path d="M-6.5 2.5L0 -2.5L6.5 2.5" transform={`rotate(${props.turn})`} fill="none" stroke="currentColor" stroke-width="1.1" />
    </svg>
  );
}

function CpcKey(props: {
  placed: PlacedCpcKey;
  keyboard: CpcKeyboardController;
  variant: CpcKeyboardVariant;
}) {
  const key = props.placed.key;
  const main = () => cpcKeyMain(key, props.variant);
  const shift = () => cpcKeyShift(key, props.variant);
  // Keypad caps print the function legend alone, with only the f italicised.
  const fkey = () => main() === key.fn;
  const lines = () => main().split('\n');
  const chevron = () => props.variant === 'cpc664' ? CHEVRON_TURN[key.id] : undefined;
  return (
    <SceneKey
      box={props.placed.box}
      sculpted={props.variant === 'cpc6128' ? 'tall' : 'deep'}
      hitClip={props.placed.hitClip}
      class={[
        'cpc464-key',
        `cpc464-key--${key.tone ?? 'dark'}`,
        `cpc464-key--${props.placed.region}`,
        props.variant === 'cpc664' ? 'cpc664-key' : '',
        props.variant === 'cpc664' ? `cpc664-key--${key.id}` : '',
        props.variant === 'cpc664' && isCpc664BlueKey(key) ? 'cpc664-key--blue' : '',
        props.variant === 'cpc6128' ? 'cpc6128-key' : '',
        props.variant === 'cpc6128' ? `cpc6128-key--${key.id}` : '',
        key.tall ? 'cpc464-key--tall' : '',
        main().length > 2 ? 'cpc464-key--word' : '',
      ].filter(Boolean).join(' ')}
      pressed={props.keyboard.isDown(key.cell)}
      label={main().replace('\n', ' ') || 'SPACE'}
      onDown={() => props.keyboard.onDown(key.cell)}
      onUp={() => props.keyboard.onUp(key.cell)}
    >
      <Show when={shift()}>
        <span class="cpc464-key__shift">{shift()}</span>
      </Show>
      <span class="cpc464-key__main">
        <Show
          when={fkey()}
          fallback={
            <Show
              when={chevron() !== undefined}
              fallback={<For each={lines()}>{(line) => <span>{line || '\u00a0'}</span>}</For>}
            >
              <Chevron turn={chevron()!} />
            </Show>
          }
        >
          <span><i>f</i>{main().slice(1)}</span>
        </Show>
      </span>
    </SceneKey>
  );
}

/** The Plus's case round the 6128's keys: the lid above, a ledge with three
 *  slanted nicks at either end, and the badge in front of the space bar. */
function PlusTrim(props: { model: '464' | '6128' }) {
  return (
    <>
      <SceneElement box={{ x: 0, y: 0, width: 744, height: 8 }} class="cpc-plus-ribs" />
      <SceneElement box={{ x: 0, y: 8, width: 744, height: 74 }} class="cpc-plus-lid case-plate"><CpcPlusLid model={props.model} /></SceneElement>
      <SceneElement box={{ x: 24, y: 88, width: 30, height: 12 }} class="cpc-plus-nicks" />
      <SceneElement box={{ x: 690, y: 88, width: 30, height: 12 }} class="cpc-plus-nicks" />
      <SceneElement box={{ x: 339, y: 315, width: 66, height: 35 }} class="case-plate"><CpcPlusBadge /></SceneElement>
    </>
  );
}

function CpcClassicKeyboard(props: { variant: CpcKeyboardVariant; plus?: '464' | '6128' }) {
  const keyboard = useCpcKeyboard();
  const is664 = () => props.variant === 'cpc664';
  const is6128 = () => props.variant === 'cpc6128';
  const modelName = () =>
    props.plus ? `${props.plus} Plus` : props.variant === 'cpc464' ? '464'
      : props.variant === 'cpc664' ? '664' : '6128';
  const scene = () => is6128() ? CPC6128_SCENE : is664() ? CPC664_SCENE : CPC464_SCENE;
  const keys = () => is6128() ? placeCpc6128Keys() : is664() ? placeCpc664Keys() : placeCpc464Keys();
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene
        width={scene().width}
        height={scene().height}
        unit={scene().unit}
        class={[
          'cpc464-keyboard',
          is664() ? 'cpc664-keyboard' : '',
          is6128() ? 'cpc6128-keyboard' : '',
          props.plus ? 'cpc-plus-keyboard' : '',
        ].filter(Boolean).join(' ')}
        surround={props.plus ? { top: 65, bottom: 46, trim: <PlusTrim model={props.plus} /> } : is6128() ? undefined : { top: 9, trim: null }}
        label={`Amstrad CPC ${modelName()} keyboard`}
      >
        <Show
          when={is6128()}
          fallback={
            <>
              {/* The recessed panel: ESC's left edge (8) to DEL's right (644.5). */}
              <SceneElement box={{ x: 8, y: 18, width: 636.5, height: 44 }} class="cpc464-badge-panel case-plate">
                <CpcPanel model={is664() ? '664' : '464'} />
              </SceneElement>
            </>
          }
        >
          <Show when={!props.plus}>
            <SceneElement box={{ x: 8, y: 8, width: 245, height: 25 }} class="case-plate"><Cpc6128Name /></SceneElement>
            <SceneElement box={{ x: 656, y: 8, width: 72, height: 25 }} class="case-plate"><Cpc6128Lamp /></SceneElement>
            <SceneElement box={{ x: 0, y: 33, width: 744, height: 9 }} class="cpc6128-header-edge" />
          </Show>
        </Show>
        <CaseOpening boxes={openingsFor(keys().map((placed) => placed.box))} />
        <For each={keys()}>
          {(placed) => (
            <CpcKey placed={placed} keyboard={keyboard} variant={props.variant} />
          )}
        </For>
      </KeyboardScene>
    </Pane>
  );
}

export function KeyboardPane() {
  return (
    <Switch>
      <Match when={currentModel() === 'cpc464'}>
        <CpcClassicKeyboard variant="cpc464" />
      </Match>
      <Match when={currentModel() === 'cpc664'}>
        <CpcClassicKeyboard variant="cpc664" />
      </Match>
      <Match when={currentModel() === 'cpc6128'}>
        <CpcClassicKeyboard variant="cpc6128" />
      </Match>
      {/* Both Plus computers kept the 6128's layout, in their own colours and
          case; only the lid tells them apart. */}
      <Match when={currentModel() === 'cpc464plus'}>
        <CpcClassicKeyboard variant="cpc6128" plus="464" />
      </Match>
      <Match when={currentModel() === 'cpc6128plus'}>
        <CpcClassicKeyboard variant="cpc6128" plus="6128" />
      </Match>
    </Switch>
  );
}
