/**
 * The Color Computer 2 and 3 keyboards, on screen: the 2's cream caps on a navy
 * plate in a grey case, the editing keys a yellower cream and BREAK red; the
 * 3's paler caps on grey, with its word keys white (layout.ts has the caps and
 * where they came from).
 *
 * The matrix is read a column at a time (PIA 0 PB strobes, PA reads rows):
 * the mirror's lines are the eight columns and its bits the rows, pressed
 * high. Physical keystrokes light the caps too.
 */

import './keyboard.css';
import { For, Show } from 'solid-js';
import { TANDY_PLATE_SIZE, TandyPlate, type TandyPlateModel } from '@/machines/shared/ui/tandy-plate.tsx';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey, type SceneBox } from '@/ui/components/KeyboardScene.tsx';
import { createMatrixKeyboard } from '@/ui/components/matrix-keyboard.ts';
import { currentModel } from '@/state/machine-state.ts';
import { activeCoco } from '../active.ts';
import {
  COCO3_KEYS, COCO3_KEYS_COLS, COCO_KEYS, COCO_KEYS_COLS, COCO_KEYS_ROWS, type CocoKeyDef,
} from './layout.ts';

/** Design units: one cap pitch, the cap inside it, and the case margin. */
const PITCH = 40;
const CAP = 38;
const MARGIN = 22;

const capBox = (key: CocoKeyDef): SceneBox => ({
  x: MARGIN + key.x * PITCH,
  y: MARGIN + key.row * PITCH,
  width: key.span * PITCH - (PITCH - CAP),
  height: CAP,
});

/** The CoCo 3's solid arrows, by the quarter turns from pointing up. */
const ARROW_TURNS: Record<string, number> = { '\u2191': 0, '\u2192': 90, '\u2193': 180, '\u2190': 270 };

const LABELS: Record<string, string> = {
  '': 'SPACE', '\u2191': 'Up', '\u2192': 'Right', '\u2193': 'Down', '\u2190': 'Left',
};

export function KeyboardPane() {
  const matrix = createMatrixKeyboard({
    keyboard: () => activeCoco()?.keyboard ?? null,
    rows: (kb) => kb.pressedColumns,
    // Lines are columns, bits are rows.
    setCell: (kb, col, row, down) => kb.setCell(row, col, down),
    rowCount: 8,
    released: 0,
    activeLow: false,
  });

  const isDown = (key: CocoKeyDef) => matrix.isDown(key.cell[1], key.cell[0]);
  const isCoco3 = () => currentModel() === 'coco3';
  /** The 2B was sold as a Tandy, the 2 before it as a Radio Shack TRS-80. */
  const plateModel = (): TandyPlateModel => isCoco3() ? 'coco3' : currentModel() === 'coco2b' ? 'coco2b' : 'coco2';
  const width = () => MARGIN * 2 + (isCoco3() ? COCO3_KEYS_COLS : COCO_KEYS_COLS) * PITCH - (PITCH - CAP);
  const height = MARGIN * 2 + COCO_KEYS_ROWS * PITCH - (PITCH - CAP);
  const plate = (): SceneBox => {
    const rim = isCoco3() ? 9 : 5;
    return { x: MARGIN - rim, y: MARGIN - rim, width: width() - 2 * (MARGIN - rim), height: height - 2 * (MARGIN - rim) };
  };

  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene
        width={width()}
        height={height}
        class={`coco-keyboard${isCoco3() ? ' coco-keyboard--coco3' : ''}`}
        surround={{
          top: 34,
          trim: (
            <SceneElement box={{ x: (width() - TANDY_PLATE_SIZE[plateModel()].width) / 2, y: 10, ...TANDY_PLATE_SIZE[plateModel()] }} class="case-plate">
              <TandyPlate model={plateModel()} />
            </SceneElement>
          ),
        }}
        label={isCoco3() ? 'Color Computer 3 keyboard' : 'Color Computer 2 keyboard'}
      >
        <CaseOpening boxes={[plate()]} />
        <For each={isCoco3() ? COCO3_KEYS : COCO_KEYS}>
          {(key) => (
            <SceneKey
              box={capBox(key)}
              sculpted="tall"
              class={`coco-key coco-key--${key.region}${key.shift ? ' coco-key--shifted' : ''}${key.main === '0' ? ' coco-key--digit' : ''}`}
              pressed={isDown(key)}
              label={LABELS[key.main] ?? key.main}
              onDown={() => matrix.press(key.cell[1], key.cell[0])}
              onUp={() => matrix.release(key.cell[1], key.cell[0])}
            >
              <Show when={key.region !== 'space'}>
                <span class="coco-key__legend">
                  <Show when={key.shift ?? key.over}>
                    <span class="coco-key__shift">{key.shift ?? key.over}</span>
                  </Show>
                  <Show
                    when={ARROW_TURNS[key.main] !== undefined}
                    fallback={<span class="coco-key__main">{key.main}</span>}
                  >
                    <svg class="coco-key__arrow" viewBox="0 0 12 12" aria-hidden="true">
                      <path d="M6 0L10 5H7.6V12H4.4V5H2Z" transform={`rotate(${ARROW_TURNS[key.main]} 6 6)`} />
                    </svg>
                  </Show>
                </span>
              </Show>
            </SceneKey>
          )}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
