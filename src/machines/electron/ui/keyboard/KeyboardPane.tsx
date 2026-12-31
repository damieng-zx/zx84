/**
 * The Acorn Electron's keyboard: cream caps in a cream case under a black
 * gridded panel, each cap with its BASIC keyword or function key printed on its
 * front. BREAK resets the machine like the real key.
 */

import './keyboard.css';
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

/** The green acorn between the two words of the badge, well over twice the
 *  height of the lettering: the nut standing up, a dark cut, its cup below, and
 *  the twig it sits on running down to the right. The cut is at y = 0 and the
 *  words' baseline at y = 29. */
function Acorn() {
  return (
    <svg viewBox="-54 -88 110 172" aria-hidden="true">
      <path d="M-48-3C-47-30-39-54-25-71C-17-81-8-86 2-86C13-86 23-80 31-69C42-53 48-29 49-3Z" />
      <path d="M-52 7H52C50 22 41 35 28 42C21 46 13 48 5 48L5 58L54 72Q58 78 51 82L42 81L-6 63L-54 51V45L-6 56V48C-15 48-24 46-31 42C-43 35-50 22-52 7Z" />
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
