/**
 * The Color Computer 2 keyboard, on screen: cream caps on a navy plate in a
 * grey case, the editing keys a yellower cream and BREAK red (layout.ts has
 * the caps and where they came from).
 *
 * The matrix is read a column at a time (PIA 0 PB strobes, PA reads rows):
 * the mirror's lines are the eight columns and its bits the rows, pressed
 * high. Physical keystrokes light the caps too.
 */

import { For, Show } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { KeyboardScene, SceneElement, SceneKey, type SceneBox } from '@/ui/components/KeyboardScene.tsx';
import { createMatrixKeyboard } from '@/ui/components/matrix-keyboard.ts';
import { activeCoco } from '../active.ts';
import { COCO_KEYS, COCO_KEYS_COLS, COCO_KEYS_ROWS, type CocoKeyDef } from './layout.ts';

/** Design units: one cap pitch, the cap inside it, and the case margin. */
const PITCH = 40;
const CAP = 34;
const MARGIN = 22;

const capBox = (key: CocoKeyDef): SceneBox => ({
  x: MARGIN + key.x * PITCH,
  y: MARGIN + key.row * PITCH,
  width: key.span * PITCH - (PITCH - CAP),
  height: CAP,
});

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
  const width = MARGIN * 2 + COCO_KEYS_COLS * PITCH - (PITCH - CAP);
  const height = MARGIN * 2 + COCO_KEYS_ROWS * PITCH - (PITCH - CAP);
  const plate: SceneBox = { x: MARGIN / 2, y: MARGIN / 2, width: width - MARGIN, height: height - MARGIN };

  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene width={width} height={height} class="coco-keyboard" label="Color Computer 2 keyboard">
        <SceneElement box={plate} class="coco-plate" />
        <For each={COCO_KEYS}>
          {(key) => (
            <SceneKey
              box={capBox(key)}
              class={`coco-key coco-key--${key.region}${key.shift ? ' coco-key--shifted' : ''}`}
              pressed={isDown(key)}
              label={key.main || 'SPACE'}
              onDown={() => matrix.press(key.cell[1], key.cell[0])}
              onUp={() => matrix.release(key.cell[1], key.cell[0])}
            >
              <Show when={key.region !== 'space'}>
                <span class="coco-key__legend">
                  <Show when={key.shift}><span class="coco-key__shift">{key.shift}</span></Show>
                  <span class="coco-key__main">{key.main}</span>
                </span>
              </Show>
            </SceneKey>
          )}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
