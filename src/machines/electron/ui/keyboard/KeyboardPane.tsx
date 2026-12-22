/**
 * The Acorn Electron's keyboard: cream caps in a cream case under a black
 * gridded panel, each cap with its BASIC keyword or function key printed on its
 * front. BREAK resets the machine like the real key.
 */

import { For, Show } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import { activeElectron } from '../active.ts';
import { useElectronKeyboard } from './keyboard-common.tsx';
import type { ElectronKeyboardController } from './keyboard-common.tsx';
import {
  ELECTRON_LAMP_BOX, ELECTRON_SCENE, placeElectronKeys, type PlacedElectronKey,
} from './scene-geometry.ts';

const OPENINGS = openingsFor(placeElectronKeys().map((placed) => placed.box));

/** The green acorn between the two words of the badge. */
function Acorn() {
  return (
    <svg viewBox="0 0 26 22" aria-hidden="true">
      <path d="M1 10C1.4 4 6 .8 12.6 .8S24 4 24.4 10Z" />
      <path d="M1 11.6H24.4C23.6 17 19.6 20.6 13.4 21L24 21.8 12.4 21.6C5.8 21 1.8 17 1 11.6Z" />
    </svg>
  );
}

function ElectronKey(props: { placed: PlacedElectronKey; keyboard: ElectronKeyboardController }) {
  const key = props.placed.key;
  const isWord = /[A-Z]{2}/.test(key.main);
  return (
    <SceneKey
      box={props.placed.box}
      sculpted={key.id === 'space' ? 'tall' : 'fronted'}
      class={[
        'elk-key',
        key.shift ? 'elk-key--shifted' : '',
        isWord ? 'elk-key--word' : '',
      ].filter(Boolean).join(' ')}
      pressed={props.keyboard.isDown(key)}
      label={key.id === 'space' ? 'SPACE' : key.main.replace('\n', ' ')}
      onDown={() => {
        if (key.id === 'break') { activeElectron()?.breakReset(); return; }
        props.keyboard.onDown(key);
      }}
      onUp={() => props.keyboard.onUp(key)}
    >
      <span class="elk-key__legend">
        <Show when={key.shift}><span class="elk-key__shift">{key.shift}</span></Show>
        <For each={key.main.split('\n')}>{(line) => <span class="elk-key__main">{line}</span>}</For>
      </span>
      <Show when={key.front}><span class="elk-key__front">{key.front}</span></Show>
    </SceneKey>
  );
}

export function KeyboardPane() {
  const keyboard = useElectronKeyboard();
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene
        width={ELECTRON_SCENE.width}
        height={ELECTRON_SCENE.height}
        unit={1}
        fill
        class="elk-keyboard"
        surround={{
          top: 44,
          trim: (
            <SceneElement box={{ x: 14, y: 0, width: ELECTRON_SCENE.width - 28, height: 44 }} class="elk-panel">
              <span class="elk-panel__name">acorn<Acorn />electron</span>
            </SceneElement>
          ),
        }}
        label="Acorn Electron keyboard"
      >
        <CaseOpening boxes={OPENINGS} />
        <For each={placeElectronKeys()}>
          {(placed) => <ElectronKey placed={placed} keyboard={keyboard} />}
        </For>
        <SceneElement box={ELECTRON_LAMP_BOX} class="elk-lamp">
          <i classList={{ 'elk-lamp--on': keyboard.capsLockOn() }} />
        </SceneElement>
      </KeyboardScene>
    </Pane>
  );
}
