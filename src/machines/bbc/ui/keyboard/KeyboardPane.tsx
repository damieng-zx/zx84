/**
 * Skeuomorphic BBC Micro keyboard: the acrylic strip over the speaker and the
 * function key overlay, the red function keys and the main QWERTY deck, filling
 * the pane's width. The Master has a face of its own (MasterKeyboard).
 */

import { For, Show } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement } from '@/ui/components/KeyboardScene.tsx';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import { currentModel } from '@/state/machine-state.ts';
import { isBbcMaster } from '../../models.ts';
import { BbcKey, BbcLeds, type BbcLamp } from './BbcKey.tsx';
import { BbcStrip } from './BbcStrip.tsx';
import { MasterKeyboard } from './MasterKeyboard.tsx';
import { useBbcKeyboard, type BbcKeyboardController } from './keyboard-common.tsx';
import { BBC_LED_BOX, BBC_SCENE, BBC_STRIP, placeBbcKeys } from './scene-geometry.ts';

/** The three beside the space bar. */
const LAMPS: readonly BbcLamp[] = [
  { id: 'motor', label: 'cassette motor' },
  { id: 'caps', label: 'caps lock' },
  { id: 'shift', label: 'shift lock' },
];

function MicroKeyboard(props: { keyboard: BbcKeyboardController }) {
  return (
    <KeyboardScene
      width={BBC_SCENE.width}
      height={BBC_SCENE.height}
      unit={1}
      fill
      class="bbc-keyboard"
      surround={{
        // With the deck's own margin, a few units of case show below the strip.
        top: BBC_STRIP.height - 3,
        trim: (
          <SceneElement box={{ x: 0, y: 0, width: BBC_SCENE.width, height: BBC_STRIP.height }} class="bbc-strip">
            <BbcStrip />
          </SceneElement>
        ),
      }}
      label="BBC Micro keyboard"
    >
      <CaseOpening boxes={openingsFor(placeBbcKeys().map((placed) => placed.box))} />
      <For each={placeBbcKeys()}>
        {(placed) => <BbcKey placed={placed} keyboard={props.keyboard} />}
      </For>
      <BbcLeds keyboard={props.keyboard} lamps={LAMPS} box={BBC_LED_BOX} />
    </KeyboardScene>
  );
}

export function KeyboardPane() {
  const keyboard = useBbcKeyboard();
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <Show when={isBbcMaster(currentModel())} fallback={<MicroKeyboard keyboard={keyboard} />}>
        <MasterKeyboard keyboard={keyboard} />
      </Show>
    </Pane>
  );
}
