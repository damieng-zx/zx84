/**
 * The Colecovision's keypad: one of the two controllers from above, without its stick and
 * side buttons, which are the Joysticks pane's. Games ask for a skill level on
 * it before they start. Drawn from a photograph (Wikimedia Commons,
 * "ColecoVision-Controller-FL"): a black grained plate with the maker's name
 * moulded into it, ten white keys with black figures, and `*` and `#` in black,
 * each key down in a well of its own.
 */

import './keyboard.css';
import { createSignal, For, onCleanup, onMount } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import type { KeypadKey } from '@/machines/colecovision/colecovision-input.ts';
import { activeColecovision } from '@/machines/colecovision/ui/active.ts';
import { KEYPAD_BADGE, KEYPAD_SCENE, placeKeypadKeys } from './keypad-geometry.ts';
import { KEYPAD_LEGENDS } from './keypad-legends.ts';

/** The Coleco name (Wikimedia Commons, "Coleco logo.svg", public domain),
 *  without the frame, which on the controller is the recess. */
const COLECO =
  'M289.6 40.3h-11.8c-.8-2.9-3.5-5-6.7-5h-18c-3.8 0-6.9 3.1-6.9 6.9v7.7c0 3.8 3.1 6.9 6.9 6.9h18c3.3 0 6.2-2.4 6.8-5.6h11.7v2c0 7-5.8 12.8-12.9 12.8h-29.2c-7.1 0-12.9-5.8-12.9-12.8V38.9c0-7.1 5.8-12.9 12.9-12.9h29.2c7.1 0 12.9 5.8 12.9 12.9z' +
  'M79.1 40.3H67.3c-.8-2.9-3.5-5-6.7-5h-18c-3.8 0-6.9 3.1-6.9 6.9v7.7c0 3.8 3.1 6.9 6.9 6.9h18c3.3 0 6.2-2.4 6.8-5.6h11.7v2c0 7-5.8 12.8-12.9 12.8H37.1c-7.1 0-12.8-5.8-12.8-12.8V38.9c0-7.1 5.8-12.9 12.8-12.9h29.2c7.1 0 12.9 5.8 12.9 12.9z' +
  'M304.6 26h31c7.1 0 12.9 5.8 12.9 12.9v14.3c0 7-5.8 12.8-12.9 12.8h-31c-7.1 0-12.8-5.8-12.8-12.8V38.9c0-7.1 5.8-12.9 12.8-12.9zM310.5 35.3c-3.8 0-6.9 3.1-6.9 6.9v7.7c0 3.8 3.1 6.9 6.9 6.9h19.2c3.8 0 6.9-3.1 6.9-6.9v-7.7c0-3.8-3.1-6.9-6.9-6.9z' +
  'M94.4 26h31c7.1 0 12.8 5.8 12.8 12.9v14.3c0 7-5.8 12.8-12.8 12.8h-31c-7.1 0-12.9-5.8-12.9-12.8V38.9c0-7.1 5.8-12.9 12.9-12.9zM100.3 35.3c-3.8 0-6.9 3.1-6.9 6.9v7.7c0 3.8 3.1 6.9 6.9 6.9h19.2c3.8 0 6.9-3.1 6.9-6.9v-7.7c0-3.8-3.1-6.9-6.9-6.9z' +
  'M200.1 42.1h30.5V50h-30.5v6.8h32.5V66h-45V26h45v9.2h-32.5z' +
  'M154.6 55.9h29V66h-41.5V26h12.5z';

function Badge() {
  return (
    <svg viewBox="24 26 325 40" preserveAspectRatio="none" aria-hidden="true">
      <path d={COLECO} fill-rule="evenodd" />
    </svg>
  );
}

function ControllerKeypad(props: { player: number }) {
  const [held, setHeld] = createSignal<readonly KeypadKey[]>([], {
    equals: (a, b) => a.length === b.length && a.every((k, i) => k === b[i]),
  });
  /** Keys held under the pointer, and the controller each is on. */
  const pressed = new Map<KeypadKey, number>();

  const set = (key: KeypadKey, down: boolean) => {
    const player = down ? props.player : pressed.get(key);
    if (player === undefined) return;
    if (down) pressed.set(key, player); else pressed.delete(key);
    activeColecovision()?.controllers.setKeypad(key, down, player);
  };

  // Per-frame poll, so host keystrokes light the keys too.
  onMount(() => {
    let raf = 0;
    const tick = () => {
      setHeld(activeColecovision()?.controllers.heldKeys(props.player) ?? []);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    onCleanup(() => {
      cancelAnimationFrame(raf);
      for (const key of [...pressed.keys()]) set(key, false);
    });
  });

  return (
    <KeyboardScene
      width={KEYPAD_SCENE.width}
      height={KEYPAD_SCENE.height}
      class="coleco-keypad"
      label={`ColecoVision controller ${props.player + 1} keypad`}
    >
      <SceneElement box={KEYPAD_BADGE} class="coleco-badge"><Badge /></SceneElement>
      <For each={placeKeypadKeys()}>
        {(placed) => (
          <SceneKey
            box={placed.box}
            class={`coleco-key coleco-key--${placed.tone}`}
            pressed={held().includes(placed.key)}
            label={placed.key}
            onDown={() => set(placed.key, true)}
            onUp={() => set(placed.key, false)}
          >
            {/* The legends are in hundredths of the pitch; a key is 80 of them. */}
            <svg viewBox="-40 -40 80 80" aria-hidden="true">
              <path d={KEYPAD_LEGENDS[placed.key]} fill-rule="evenodd" />
            </svg>
          </SceneKey>
        )}
      </For>
    </KeyboardScene>
  );
}

export function KeyboardPane() {
  const [player, setPlayer] = createSignal(0);
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <div class="coleco-controllers">
        <For each={[0, 1]}>
          {(which) => (
            <button
              class={`btn btn-sm${player() === which ? ' active' : ''}`}
              aria-pressed={player() === which}
              onClick={() => setPlayer(which)}
            >Controller {which + 1}</button>
          )}
        </For>
      </div>
      <ControllerKeypad player={player()} />
    </Pane>
  );
}
