/** Skeuomorphic Apple III keyboards: the original's dark brown caps with light
 *  ones among them, and the Plus's taupe ones. */

import '@/machines/shared/ui/apple-keyboard.css';
import { For, Index, Match, Show, Switch } from 'solid-js';
import { APPLE, Apple3Badge } from '@/machines/shared/ui/AppleBadge.tsx';
import { currentModel } from '@/state/machine-state.ts';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { Pane } from '@/ui/components/Pane.tsx';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import { useApple3Keyboard } from './keyboard-common.ts';
import { APPLE3_CAPS, APPLE3_LAMP, APPLE3_PLUS_CAPS, APPLE3_PLUS_LAMP, APPLE3_SCENE, type Apple3KeyDef } from './layout.ts';

/** The Apple keys' logo: outlined on the open one, filled on the solid one. */
const Logo = (props: { solid: boolean }) => (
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

function Legend(props: { key: Apple3KeyDef }) {
  return (
    <Switch>
      <Match when={props.key.region === 'apple'}><Logo solid={props.key.code === 'AltRight'} /></Match>
      <Match when={props.key.region !== 'space'}>
        <span class="a2-key__legend">
          <Show when={props.key.shift}><span class="a2-key__shift">{props.key.shift}</span></Show>
          <Index each={props.key.main.split('\n')}>{(line) => <span class="a2-key__main">{line()}</span>}</Index>
        </span>
      </Match>
    </Switch>
  );
}

export function KeyboardPane() {
  const plus = () => currentModel() === 'apple3-plus';
  const keys = () => (plus() ? APPLE3_PLUS_CAPS : APPLE3_CAPS);
  const keyboard = useApple3Keyboard(keys);
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene
        width={APPLE3_SCENE.width}
        height={APPLE3_SCENE.height}
        class={`a2-keyboard a2-keyboard--${plus() ? 'apple3-plus' : 'apple3'}`}
        surround={{
          top: 66,
          trim: (
            <SceneElement box={{ x: 72, y: 9, width: 188, height: 53 }} class="case-plate">
              <Apple3Badge plus={plus()} />
            </SceneElement>
          ),
        }}
        label={plus() ? 'Apple /// Plus keyboard' : 'Apple /// keyboard'}
      >
        <CaseOpening boxes={openingsFor(keys().map((key) => key.box))} />
        <SceneElement box={plus() ? APPLE3_PLUS_LAMP : APPLE3_LAMP} class="a3-lamp" />
        <For each={keys()}>
          {(key) => (
            <SceneKey
              box={key.box}
              sculpted={key.region === 'reset' ? undefined : 'deep'}
              class={[
                'a2-key',
                `a2-key--${key.region === 'reset' ? 'reset-bar' : key.region}`,
                key.light ? 'a2-key--light' : '',
                key.shift ? 'a2-key--shifted' : '',
              ].filter(Boolean).join(' ')}
              pressed={keyboard.isDown(key)}
              label={key.main.replace('\n', ' ') || 'SPACE'}
              onDown={() => keyboard.onDown(key)}
              onUp={() => keyboard.onUp(key)}
            >
              <Legend key={key} />
            </SceneKey>
          )}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
