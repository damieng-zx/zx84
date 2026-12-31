/**
 * The TRS-80 keyboard, on screen: the Model I's or the Model III's, black
 * caps with white legends and cream ENTERs on a dark plate in a silver case
 * (layout.ts has the caps and where they came from).
 *
 * The matrix is eight rows, active high; physical keystrokes light the caps
 * too, through the shared matrix mirror. The Model III's RESET is not on the
 * matrix: it holds the board's RESET line (an NMI the ROM restarts on).
 */

import './keyboard.css';
import { For, Show, createSignal } from 'solid-js';
import { TANDY_PLATE_SIZE, TandyPlate } from '@/machines/shared/ui/tandy-plate.tsx';
import { Pane } from '@/ui/components/Pane.tsx';
import { CaseOpening, KeyboardScene, SceneElement, SceneKey, type SceneBox } from '@/ui/components/KeyboardScene.tsx';
import { createMatrixKeyboard } from '@/ui/components/matrix-keyboard.ts';
import { currentModel } from '@/state/machine-state.ts';
import { activeTrs80 } from '../active.ts';
import { isTrs80Model } from '../../models.ts';
import { trs80Deck, type Trs80KeyDef } from './layout.ts';

/** Design units: one cap pitch, the cap inside it, and the case margin. */
const PITCH = 40;
const CAP = 38;
const MARGIN = 22;

const capBox = (key: Trs80KeyDef): SceneBox => ({
  x: MARGIN + key.x * PITCH,
  y: MARGIN + key.row * PITCH,
  width: key.span * PITCH - (PITCH - CAP),
  height: key.region === 'reset' ? key.span * PITCH - (PITCH - CAP) : CAP,
});

export function KeyboardPane() {
  const model = () => {
    const m = currentModel();
    return isTrs80Model(m) ? m : 'trs80m1';
  };
  const deck = () => trs80Deck(model());

  const matrix = createMatrixKeyboard({
    keyboard: () => activeTrs80()?.keyboard ?? null,
    rows: (kb) => kb.rows,
    setCell: (kb, row, bit, down) => kb.setCell(row, bit, down),
    rowCount: 8,
    released: 0,
    activeLow: false,
  });
  const [resetDown, setResetDown] = createSignal(false);
  const pressReset = (down: boolean) => {
    setResetDown(down);
    activeTrs80()?.setResetButton(down);
  };

  const isDown = (key: Trs80KeyDef) => key.cell ? matrix.isDown(key.cell[0], key.cell[1]) : resetDown();
  const onDown = (key: Trs80KeyDef) => key.cell ? matrix.press(key.cell[0], key.cell[1]) : pressReset(true);
  const onUp = (key: Trs80KeyDef) => key.cell ? matrix.release(key.cell[0], key.cell[1]) : pressReset(false);

  const width = () => MARGIN * 2 + deck().cols * PITCH - (PITCH - CAP);
  const height = MARGIN * 2 + 5 * PITCH - (PITCH - CAP);
  const plateModel = () => model() === 'trs80m3' ? 'model3' : 'model1';
  /** The Model I's plate starts over the 6 key and ends over the -; the Model
   *  III's is up between its disk drives, so here it goes in the middle. */
  const plateX = () => plateModel() === 'model1' ? MARGIN + 6.4 * PITCH : (width() - TANDY_PLATE_SIZE.model3.width) / 2;
  const plate = (): SceneBox => ({ x: MARGIN - 5, y: MARGIN - 5, width: width() - 2 * MARGIN + 10, height: height - 2 * MARGIN + 10 });

  return (
    <Pane id="keyboard-panel" label="Keyboard" floatable>
      <KeyboardScene
        width={width()}
        height={height}
        class="trs80-keyboard"
        surround={{
          top: 34,
          trim: (
            <SceneElement box={{ x: plateX(), y: 10, ...TANDY_PLATE_SIZE[plateModel()] }} class="case-plate">
              <TandyPlate model={plateModel()} />
            </SceneElement>
          ),
        }}
        label={model() === 'trs80m3' ? 'TRS-80 Model III keyboard' : 'TRS-80 Model I keyboard'}
      >
        <CaseOpening boxes={[plate()]} />
        <For each={deck().keys}>
          {(key) => (
            <SceneKey
              box={capBox(key)}
              sculpted="tall"
              class={`trs80-key trs80-key--${key.region}${key.shift ? ' trs80-key--shifted' : ''}`}
              pressed={isDown(key)}
              label={key.main || 'SPACE'}
              onDown={() => onDown(key)}
              onUp={() => onUp(key)}
            >
              <Show when={key.region !== 'space'}>
                <span class="trs80-key__legend">
                  <Show when={key.shift}><span class="trs80-key__shift">{key.shift}</span></Show>
                  <span class="trs80-key__main">{key.main}</span>
                </span>
              </Show>
            </SceneKey>
          )}
        </For>
      </KeyboardScene>
    </Pane>
  );
}
