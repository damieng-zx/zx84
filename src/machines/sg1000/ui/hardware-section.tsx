/**
 * The SG-1000's own Hardware-pane option: which board the cartridge in the slot
 * is on, for the RAM some boards add. Shown while one is inserted.
 */

import { For, Show, createMemo, createSignal } from 'solid-js';
import { resetMachine } from '@/shell/lifecycle.ts';
import { cartridgeName } from '@/state/machine-state.ts';
import { SG_BOARDS, detectSgBoard, isSgBoard } from '../cartridge.ts';
import { activeSg1000 } from './active.ts';

function BoardRow() {
  // Bumped after a change, since the board lives on the machine, not in a signal.
  const [version, setVersion] = createSignal(0);
  const current = (): string => {
    version();
    cartridgeName();
    return activeSg1000()?.memory.cartridgeBoard ?? 'plain';
  };
  // A memo: every option asks, and detecting reads the whole image.
  const detected = createMemo((): string => {
    cartridgeName();
    const rom = activeSg1000()?.memory.cartridgeRom;
    return rom ? detectSgBoard(rom) : 'plain';
  });
  return (
    <div class="slider-row">
      <span
        class="slider-label"
        title={'The board of the cartridge in the slot, which decides whether it has RAM of its own. '
          + 'It is worked out from the ROM; choose it here if that is wrong. '
          + 'Changing it switches the machine off and on.'}
      >
        Cartridge board
      </span>
      <select
        value={current()}
        onChange={(event) => {
          const value = (event.target as HTMLSelectElement).value;
          const m = activeSg1000();
          if (!m || !isSgBoard(value)) return;
          m.setCartridgeBoard(value);
          setVersion(version() + 1);
          resetMachine();
        }}
      >
        <For each={SG_BOARDS}>
          {board => (
            <option value={board.id}>
              {board.id === detected() ? `${board.label} — detected` : board.label}
            </option>
          )}
        </For>
      </select>
    </div>
  );
}

export function Sg1000HardwareSection() {
  return (
    <Show when={cartridgeName()}>
      <BoardRow />
    </Show>
  );
}
