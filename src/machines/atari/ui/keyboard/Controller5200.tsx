/**
 * The Atari 5200's keypad: controller 1 from above, without its stick and fire
 * buttons, which are the Joysticks pane's. Drawn from photographs (Wikimedia
 * Commons, "Atari-5200-Controller-FL" and "Atari 5200 (7973364982)"): START,
 * PAUSE and RESET in a strip of smoked windows at the top, the silver nameplate
 * with its rainbow line, and twelve black keys with yellow figures below.
 */

import { createSignal, For, onCleanup, onMount } from 'solid-js';
import { KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { activeAtari } from '@/machines/atari/ui/active.ts';
import type { Keypad5200Key } from '@/machines/atari/controllers-5200.ts';
import { FUJI, XlLettering } from './AtariPlate.tsx';
import { KEYPAD_5200_PLATE, KEYPAD_5200_SCENE, KEYPAD_5200_STRIP, placeKeypad5200 } from './keypad-5200-geometry.ts';

/** The nameplate: a Fuji, the name, and the line under it. */
function Nameplate() {
  return (
    <>
      <svg class="a5200-plate__fuji" viewBox="0 0 24 24" aria-hidden="true"><path d={FUJI} /></svg>
      <div class="a5200-plate__name"><XlLettering name="5200" /></div>
      <div class="a5200-plate__line" />
    </>
  );
}

export function Controller5200() {
  const [held, setHeld] = createSignal<readonly Keypad5200Key[]>([], {
    equals: (a, b) => a.length === b.length && a.every((k, i) => k === b[i]),
  });
  /** Keys held under the pointer. */
  const pressed = new Set<Keypad5200Key>();

  const set = (key: Keypad5200Key, down: boolean) => {
    if (down) pressed.add(key);
    else if (!pressed.delete(key)) return;
    activeAtari()?.setKeypadKey(0, key, down);
  };

  // Per-frame poll, so host keystrokes light the keys too.
  onMount(() => {
    let raf = 0;
    const tick = () => {
      setHeld(activeAtari()?.controllers?.held(0) ?? []);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    onCleanup(() => {
      cancelAnimationFrame(raf);
      for (const key of [...pressed]) set(key, false);
    });
  });

  return (
    <KeyboardScene
      width={KEYPAD_5200_SCENE.width}
      height={KEYPAD_5200_SCENE.height}
      class="a5200-keypad"
      label="Atari 5200 controller keypad"
    >
      <SceneElement box={KEYPAD_5200_STRIP} class="a5200-strip" />
      <SceneElement box={KEYPAD_5200_PLATE} class="a5200-plate"><Nameplate /></SceneElement>
      <For each={placeKeypad5200()}>
        {(placed) => (
          <SceneKey
            box={placed.box}
            class={`a5200-key a5200-key--${placed.tone}${placed.key === '*' ? ' a5200-key--star' : ''}`}
            pressed={held().includes(placed.key)}
            label={placed.legend}
            onDown={() => set(placed.key, true)}
            onUp={() => set(placed.key, false)}
          >
            <span>{placed.legend}</span>
          </SceneKey>
        )}
      </For>
    </KeyboardScene>
  );
}
