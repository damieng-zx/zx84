/**
 * Skeuomorphic Memotech MTX keyboard: the key deck and its badge strip. The
 * MTX500, MTX512 and RS128 share the deck, so only the badge's model name
 * changes between them.
 */

import { For, Show } from 'solid-js';
import { layoutStrokes, StrokeText, type Alphabet } from '@/machines/shared/ui/stroke-lettering.tsx';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey } from '@/ui/components/KeyboardScene.tsx';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import { currentModel } from '@/state/machine-state.ts';
import { useMtxKeyboard } from './keyboard-common.tsx';
import type { MtxKeyboardController } from './keyboard-common.tsx';
import {
  MTX_BADGE,
  MTX_SCENE,
  placeMtxKeys,
  type PlacedMtxKey,
} from './scene-geometry.ts';

const BADGE_NAMES: Record<string, string> = {
  mtx500: 'MTX500',
  mtx512: 'MTX512',
  rs128: 'RS128',
};

function MtxKey(props: { placed: PlacedMtxKey; keyboard: MtxKeyboardController }) {
  const key = props.placed.key;
  const lines = () => key.main.split('\n');
  const isWord = key.main.length > 1;
  return (
    <SceneKey
      box={props.placed.box}
      sculpted="tall"
      class={[
        'mtx-key',
        `mtx-key--${key.region}`,
        `mtx-key--${key.id}`,
        key.shift ? 'mtx-key--shifted' : '',
        isWord ? 'mtx-key--word' : '',
      ].filter(Boolean).join(' ')}
      pressed={props.keyboard.isDown(key.cell)}
      label={key.main.replace('\n', ' ') || 'SPACE'}
      onDown={() => props.keyboard.onDown(key.cell)}
      onUp={() => props.keyboard.onUp(key.cell)}
    >
      <Show when={key.shift}>
        <span class="mtx-key__shift">{key.shift}</span>
      </Show>
      <span class="mtx-key__main">
        <For each={lines()}>{(line) => <span>{line}</span>}</For>
      </span>
    </SceneKey>
  );
}

const w = (d: string, width = 14) => ({ d, width });

/** Memotech's thin squared capitals, 14 by 14. */
const LETTERS: Alphabet = {
  M: w('M0 14V0L8 9L16 0V14', 16), E: w('M14 0H0V14H14M0 7H12'), T: w('M0 0H14M7 0V14'),
  O: w('M2.5 0H13.5Q16 0 16 2.5V11.5Q16 14 13.5 14H2.5Q0 14 0 11.5V2.5Q0 0 2.5 0Z', 16),
  C: w('M15 0H2.5Q0 0 0 2.5V11.5Q0 14 2.5 14H15', 15), H: w('M0 0V14M14 0V14M0 7H14'),
  X: w('M0 0L15 14M15 0L0 14', 15), R: w('M0 14V0H12Q14 0 14 2V5.5Q14 7.5 12 7.5H0M9 7.5L14 14'),
  S: w('M14 0H2Q0 0 0 2V5Q0 7 2 7H12Q14 7 14 9V12Q14 14 12 14H0'),
  0: w('M2.5 0H13.5Q16 0 16 2.5V11.5Q16 14 13.5 14H2.5Q0 14 0 11.5V2.5Q0 0 2.5 0Z', 16),
  1: w('M0 0H3V14', 3), 2: w('M0 0H12Q14 0 14 2V5Q14 7 12 7H2Q0 7 0 9V14H14'),
  5: w('M14 0H0V6H12Q14 6 14 8V12Q14 14 12 14H0'),
  8: w('M2 0H12Q14 0 14 2V12Q14 14 12 14H2Q0 14 0 12V2Q0 0 2 0ZM0 7H14'),
};

export function KeyboardPane() {
  const keyboard = useMtxKeyboard();
  const badge = () => BADGE_NAMES[currentModel()] ?? 'MTX';
  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene
        width={MTX_SCENE.width}
        height={MTX_SCENE.height}
        unit={MTX_SCENE.unit}
        class="mtx-keyboard"
        frameClass="mtx-keyboard-frame"
        label={`Memotech ${badge()} keyboard`}
      >
        <SceneElement box={MTX_BADGE} class="mtx-badge">
          <svg viewBox="0 0 834 24" role="img" aria-label={`MEMOTECH ${badge()}`}>
            <StrokeText text="MEMOTECH" alphabet={LETTERS} x={2} y={7} scale={0.74} weight={1.9} tracking={4} round />
            <StrokeText text={badge()} alphabet={LETTERS} x={832 - layoutStrokes(badge(), LETTERS, 4).width * 1.2} y={1} scale={1.2} weight={1.6} tracking={4} round />
          </svg>
          <i class="mtx-badge__rule" />
        </SceneElement>
        <CaseOpening boxes={openingsFor(placeMtxKeys().map((placed) => placed.box))} />
        <For each={placeMtxKeys()}>
          {(placed) => <MtxKey placed={placed} keyboard={keyboard} />}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
