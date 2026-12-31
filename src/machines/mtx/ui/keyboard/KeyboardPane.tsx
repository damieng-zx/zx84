/**
 * Skeuomorphic Memotech MTX keyboard: the key deck and its badge strip. The
 * MTX500, MTX512 and RS128 share the deck, so only the badge's model name
 * changes between them.
 */

import './keyboard.css';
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
      sculpted="deep"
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

/** Memotech's thin squared capitals, 14 by 14; free ends run on for `level` to trim. */
const LETTERS: Alphabet = {
  M: w('M0 17V0L8 9L16 0V17', 16), E: w('M14 0H0V14H14M0 7H12'), T: w('M0 0H14M7 0V17'),
  O: w('M2.5 0H13.5Q16 0 16 2.5V11.5Q16 14 13.5 14H2.5Q0 14 0 11.5V2.5Q0 0 2.5 0Z', 16),
  C: w('M15 0H2.5Q0 0 0 2.5V11.5Q0 14 2.5 14H15', 15), H: w('M0 -3V17M14 -3V17M0 7H14'),
  X: w('M-1.79 -3L16.79 17M16.79 -3L-1.79 17', 15), R: w('M0 17V0H12Q14 0 14 2V5.5Q14 7.5 12 7.5H0M9 7.5L16.3 17'),
  S: w('M14 0H2Q0 0 0 2V5Q0 7 2 7H12Q14 7 14 9V12Q14 14 12 14H0'),
  0: w('M2.5 0H13.5Q16 0 16 2.5V11.5Q16 14 13.5 14H2.5Q0 14 0 11.5V2.5Q0 0 2.5 0Z', 16),
  1: w('M0 0H3V17', 3), 2: w('M0 0H12Q14 0 14 2V5Q14 7 12 7H2Q0 7 0 9V14H14'),
  5: w('M14 0H0V6H12Q14 6 14 8V12Q14 14 12 14H0'),
  8: w('M2 0H12Q14 0 14 2V12Q14 14 12 14H2Q0 14 0 12V2Q0 0 2 0ZM0 7H14'),
};

const MEMOTECH_WIDTH = layoutStrokes('MEMOTECH', LETTERS, 3.5).width * 0.8 + 2;
const MODEL_SCALE = 1.4;

export function KeyboardPane() {
  const keyboard = useMtxKeyboard();
  const badge = () => BADGE_NAMES[currentModel()] ?? 'MTX';
  /** The model name ends in line with the last key. */
  const modelX = () => 836 - layoutStrokes(badge(), LETTERS, 4).width * MODEL_SCALE;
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
          <svg viewBox="0 0 838 44" role="img" aria-label={`MEMOTECH ${badge()}`}>
            {/* The red line runs the width of the case, broken around each name. */}
            <path d={`M-600 29H-2M${MEMOTECH_WIDTH + 3} 29H${modelX() - 3}M840 29H1500`} stroke="#c43a2c" stroke-width="1.3" />
            <StrokeText text="MEMOTECH" alphabet={LETTERS} x={1} y={20} scale={0.8} weight={2.3} tracking={3.5} round level={[0, 14]} />
            <StrokeText text={badge()} alphabet={LETTERS} x={modelX()} y={12} scale={MODEL_SCALE} weight={1.8} tracking={4} round level={[0, 14]} />
          </svg>
        </SceneElement>
        <CaseOpening boxes={openingsFor(placeMtxKeys().map((placed) => placed.box))} />
        <For each={placeMtxKeys()}>
          {(placed) => <MtxKey placed={placed} keyboard={keyboard} />}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
