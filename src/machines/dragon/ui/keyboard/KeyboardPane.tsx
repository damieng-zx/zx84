import './keyboard.css';
import { For, Show } from 'solid-js';
import { DragonPlate } from './DragonPlate.tsx';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey, type SceneBox } from '@/ui/components/KeyboardScene.tsx';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import { createMatrixKeyboard } from '@/ui/components/matrix-keyboard.ts';
import { currentModel } from '@/state/machine-state.ts';
import { activeDragon } from '../active.ts';
import { DRAGON_CAPS, DRAGON_KEYS_COLS, DRAGON_KEYS_ROWS, type DragonKeyDef } from './layout.ts';

/** Design units: one cap pitch, the cap inside it, and the case margin. */
const PITCH = 40;
const CAP = 38;
const MARGIN = 17;

const capBox = (key: DragonKeyDef): SceneBox => ({
  x: MARGIN + key.x * PITCH,
  y: MARGIN + key.row * PITCH,
  width: key.span * PITCH - (PITCH - CAP),
  height: CAP,
});

export function KeyboardPane() {
  const is64 = () => currentModel() === 'dragon64';
  const matrix = createMatrixKeyboard({
    keyboard: () => activeDragon()?.keyboard ?? null,
    rows: (kb) => kb.pressedColumns,
    // Lines are columns, bits are rows.
    setCell: (kb, col, row, down) => kb.setCell(row, col, down),
    rowCount: 8,
    released: 0,
    activeLow: false,
  });

  const isDown = (key: DragonKeyDef) => matrix.isDown(key.cell[1], key.cell[0]);
  const width = MARGIN * 2 + DRAGON_KEYS_COLS * PITCH - (PITCH - CAP);
  const height = MARGIN * 2 + DRAGON_KEYS_ROWS * PITCH - (PITCH - CAP);

  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene width={width} height={height} class={is64() ? 'dragon-keyboard dragon-keyboard--64' : 'dragon-keyboard'}
        surround={{
          top: 42,
          trim: (
            <SceneElement box={{ x: 14, y: 9, width: 230, height: is64() ? 30 : 34 }} class="case-plate">
              <DragonPlate is64={is64()} />
            </SceneElement>
          ),
        }}
        label={is64() ? 'Dragon 64 keyboard' : 'Dragon 32 keyboard'}>
        <CaseOpening boxes={openingsFor(DRAGON_CAPS.map(capBox))} />
        <For each={DRAGON_CAPS}>
          {(key) => (
            <SceneKey
              box={capBox(key)}
              sculpted="tall"
              class={`dragon-key dragon-key--${key.region}${key.shift ? ' dragon-key--shifted' : ''}`}
              pressed={isDown(key)}
              label={key.main || 'SPACE'}
              onDown={() => matrix.press(key.cell[1], key.cell[0])}
              onUp={() => matrix.release(key.cell[1], key.cell[0])}
            >
              <Show when={key.region !== 'space'}>
                <span class="dragon-key__legend">
                  <Show when={key.shift}><span class="dragon-key__shift">{key.shift}</span></Show>
                  <span class="dragon-key__main">{key.main}</span>
                </span>
              </Show>
            </SceneKey>
          )}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
