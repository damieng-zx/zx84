/**
 * The Oric keyboard, on screen.
 *
 * The two machines share a key matrix and the same physical arrangement of caps,
 * but look nothing alike, so the pane renders one of two decks:
 *
 *  - **Atmos**: charcoal case, black character caps carrying their legends, and
 *    every control cap (ESC/CTRL/SHIFT/DEL/RETURN/arrows/FUNCT) in orange.
 *  - **Oric-1**: cream case, *blank* cream chiclet caps, and all the legends
 *    silkscreened in white on the black plate above each key. It has no FUNCT.
 *
 * The layout *data* is shared; the two decks differ in appearance, in the cap
 * height (the Oric-1's caps are shorter so the plate has room to write on), and
 * in the FUNCT cap.
 */

import './keyboard.css';
import { For, Show } from 'solid-js';
import { ORIC_PLATE_SIZE, OricPlate } from './OricPlate.tsx';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { useOricKeyboard } from './keyboard-common.tsx';
import type { OricKeyboardController } from './keyboard-common.tsx';
import { isFunctCap, modelHasFunctKey } from './layout.ts';
import { atmosDeck, oric1Deck, type PlacedOricKey } from './scene-geometry.ts';

function OricKey(props: { placed: PlacedOricKey; keyboard: OricKeyboardController; blank: boolean }) {
  const key = props.placed.key;
  const lines = (): string[] => key.main.split('\n');
  return (
    <SceneKey
      box={props.placed.box}
      sculpted={props.blank ? undefined : 'deep'}
      class={[
        'oric-key',
        `oric-key--${key.region}`,
        `oric-key--${key.id}`,
        key.control ? 'oric-key--control' : '',
        key.shift ? 'oric-key--shifted' : '',
      ].filter(Boolean).join(' ')}
      pressed={props.keyboard.isDown(key)}
      label={key.main.replace('\n', ' ') || 'SPACE'}
      onDown={() => props.keyboard.onDown(key)}
      onUp={() => props.keyboard.onUp(key)}
    >
      <Show when={key.region !== 'space'}>
        <span class="oric-key__legend">
          <Show when={key.shift}>
            <span class="oric-key__shift">{key.shift}</span>
          </Show>
          <span class="oric-key__main">
            <For each={lines()}>{(line) => <span>{line}</span>}</For>
          </span>
        </span>
      </Show>
    </SceneKey>
  );
}

export function KeyboardPane() {
  const keyboard = useOricKeyboard();
  const showFunct = modelHasFunctKey();
  const deck = showFunct ? atmosDeck() : oric1Deck();
  // The Oric-1's top row of legends is printed above its caps, so its plate runs
  // a little further up to hold them.
  const plate = showFunct
    ? deck.plate
    : { ...deck.plate, y: deck.plate.y - 10, height: deck.plate.height + 10 };
  /** Where a plate starts, counted in key pitches from the left of the 1 key. */
  const plateX = (pitches: number): number => {
    const [one, two] = deck.keys;
    return one!.box.x + (pitches - 1) * (two!.box.x - one!.box.x);
  };
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene
        width={deck.scene.width}
        height={deck.scene.height}
        class={showFunct ? 'oric-keyboard oric-keyboard--atmos' : 'oric-keyboard oric-keyboard--oric1'}
        surround={{
          top: showFunct ? 46 : 66,
          trim: (<>
            <SceneElement
              box={showFunct
                ? { x: plateX(12.25), y: 8, ...ORIC_PLATE_SIZE.atmos }
                : { x: plateX(12), y: 8, ...ORIC_PLATE_SIZE.oric1 }}
              class="case-plate"
            >
              <OricPlate atmos={showFunct} />
            </SceneElement>
            <Show when={!showFunct}>
              <SceneElement box={{ x: 0, y: 47, width: deck.scene.width, height: 12 }} class="case-band oric1-lines" />
            </Show>
          </>),
        }}
        label={showFunct ? 'Oric Atmos keyboard' : 'Oric-1 keyboard'}
      >
        <CaseOpening boxes={[plate]} />
        <For each={deck.keys}>
          {(placed) => (
            <Show when={showFunct || !isFunctCap(placed.key)}>
              <OricKey placed={placed} keyboard={keyboard} blank={!showFunct} />
            </Show>
          )}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
