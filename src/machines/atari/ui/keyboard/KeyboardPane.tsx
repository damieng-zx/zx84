/**
 * The Atari keyboard pane, showing the running model's face: the 400's flat
 * membrane sheet with the console keys (SYSTEM RESET, OPTION, SELECT, START)
 * beside it, the 800's moulded caps in Atari800Keyboard.tsx, one of the XL
 * faces in XlKeyboard.tsx, or the grey XE in XeKeyboard.tsx. The 5200 has no
 * keyboard, and shows its controller's keypad (Controller5200.tsx).
 */

import './keyboard.css';
import { For, Match, Show, Switch } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import {
  KeyboardScene,
  SceneElement,
  SceneKey,
} from '@/ui/components/KeyboardScene.tsx';
import { currentModel } from '@/state/machine-state.ts';
import { atariModelName, isAtariModel, type AtariModel } from '@/machines/atari/models.ts';
import { Atari800Keyboard } from './Atari800Keyboard.tsx';
import { AtariPlate, FujiLogo } from './AtariPlate.tsx';
import { useAtariKeyboard } from './keyboard-common.tsx';
import { Controller5200 } from './Controller5200.tsx';
import { XeKeyboard, type XeName } from './XeKeyboard.tsx';
import { XlKeyboard } from './XlKeyboard.tsx';
import {
  ATARI400_CONSOLE,
  ATARI400_DECK,
  ATARI400_POWER_LAMP,
  ATARI400_SCENE,
  placeAtari400Keys,
  type PlacedAtari400Key,
} from './scene-geometry.ts';

const LABELS: Readonly<Record<string, string>> = {
  space: 'SPACE',
  inverse: 'Inverse video',
  caps: 'CAPS LOWR',
};

function Atari400Key(props: {
  placed: PlacedAtari400Key;
  keyboard: ReturnType<typeof useAtariKeyboard>;
}) {
  const key = props.placed.key;
  const isWord = key.main.length > 1;
  return (
    <SceneKey
      box={props.placed.box}
      class={[
        'atari400-key',
        `atari400-key--${key.tone}`,
        `atari400-key--${key.id}`,
        key.shift ? 'atari400-key--shifted' : '',
        isWord ? 'atari400-key--word' : '',
      ].filter(Boolean).join(' ')}
      pressed={props.keyboard.isDown(key.action)}
      label={LABELS[key.id] ?? key.main}
      onDown={() => props.keyboard.onDown(key.action)}
      onUp={() => props.keyboard.onUp(key.action)}
    >
      {/* Two-legend keys are printed in two halves, the upper one orange. */}
      <Show when={key.shift}>
        <span class="atari400-key__upper">
          <Show when={key.aux}><span class="atari400-key__aux">{key.aux}</span></Show>
          <span>{key.shift}</span>
        </span>
      </Show>
      <Show when={key.id === 'inverse'} fallback={<span class="atari400-key__main">{key.main}</span>}>
        <span class="atari400-key__main"><FujiLogo class="atari400-key__logo" /></span>
      </Show>
    </SceneKey>
  );
}

function Atari400Keyboard() {
  const keyboard = useAtariKeyboard();
  return (
    <KeyboardScene
      width={ATARI400_SCENE.width}
      height={ATARI400_SCENE.height}
      unit={ATARI400_SCENE.unit}
      class="atari400-keyboard"
      surround={{
        top: 78,
        trim: (
          <SceneElement box={{ x: 140, y: 11, width: 312, height: 61 }} class="case-plate">
            <AtariPlate model="400" />
          </SceneElement>
        ),
      }}
      label="Atari 400 keyboard"
    >
      <SceneElement box={ATARI400_DECK} class="atari400-deck" />
      <SceneElement box={ATARI400_CONSOLE} class="atari400-deck atari400-deck--console" />
      <SceneElement box={ATARI400_POWER_LAMP} class="atari400-lamp" />

      <For each={placeAtari400Keys()}>
        {(placed) => <Atari400Key placed={placed} keyboard={keyboard} />}
      </For>
    </KeyboardScene>
  );
}

const XE_NAMES: Readonly<Partial<Record<AtariModel, XeName>>> = {
  atari65xe: '65XE',
  atari130xe: '130XE',
  atari800xe: '800XE',
};

export function KeyboardPane() {
  const model = () => {
    const current = currentModel();
    return isAtariModel(current) ? current : 'atari400';
  };
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <Switch fallback={<XlKeyboard variant="xl" name={atariModelName(model())} />}>
        <Match when={model() === 'atari400'}>
          <Atari400Keyboard />
        </Match>
        <Match when={model() === 'atari800'}>
          <Atari800Keyboard />
        </Match>
        <Match when={model() === 'atari1200xl'}>
          <XlKeyboard variant="1200xl" name="1200XL" />
        </Match>
        <Match when={model() === 'atari5200'}>
          <Controller5200 />
        </Match>
        <Match when={XE_NAMES[model()]}>
          {(name) => <XeKeyboard name={name()} />}
        </Match>
      </Switch>
    </Pane>
  );
}
