/**
 * Atari 2600 Hardware-pane options: the TV standard the console is made for,
 * what is in its two controller ports, and the board of the cartridge in it.
 */

import { For, Show } from 'solid-js';
import { boardInfo, boardsFor, isBoardId } from '@/machines/atari2600/boards.ts';
import { chooseBoard } from '@/machines/atari2600/detect.ts';
import { activeAtari2600 } from '@/machines/atari2600/ui/active.ts';
import { applyDisplaySettings } from '@/shell/settings.ts';
import { cartridgeName } from '@/state/machine-state.ts';
import * as settings from '@/store/settings.ts';

/** The board list's entry for the one the machine works out. */
const DETECTED = 'auto';

function set(key: string, value: string): void {
  settings.setTextSetting(key, value);
  applyDisplaySettings();
}

export function Atari2600HardwareSection() {
  const cartridge = () => {
    // What is in the slot, and on which board, changes with these.
    cartridgeName();
    settings.atari2600Boards();
    return activeAtari2600()?.cartridgeInfo ?? null;
  };
  /** The user's choice for this cartridge, or DETECTED. */
  const chosen = () => {
    const info = cartridge();
    return info !== null && info.board !== info.detected ? info.board : DETECTED;
  };

  return (
    <>
      <div class="slider-row">
        <span
          class="slider-label"
          title="The television the console is made for. Auto uses the one the cartridge's program is timed for."
        >TV</span>
        <select
          aria-label="TV standard"
          value={settings.atari2600Tv()}
          onChange={(event) => set('atari2600-tv', event.currentTarget.value)}
        >
          <option value="auto">Auto</option>
          <option value="ntsc">NTSC (60 Hz)</option>
          <option value="pal">PAL (50 Hz)</option>
        </select>
      </div>
      <div class="slider-row">
        <span
          class="slider-label"
          title="What is plugged into the controller ports. Left and right, a gamepad's stick or a captured mouse turn a paddle."
        >Controllers</span>
        <select
          aria-label="Controllers"
          value={settings.atari2600Controllers()}
          onChange={(event) => set('atari2600-controllers', event.currentTarget.value)}
        >
          <option value="joysticks">Joysticks</option>
          <option value="paddles">Paddles</option>
        </select>
      </div>
      <Show when={cartridge()}>
        {(info) => (
          <div class="slider-row">
            <span
              class="slider-label"
              title="The circuit board in the cartridge, which decides how it switches banks. The file does not say, so it is worked out by trying the program. Changing it switches the console off and on."
            >Cartridge</span>
            <select
              aria-label="Cartridge type"
              value={chosen()}
              onChange={(event) => {
                const { value } = event.currentTarget;
                set('atari2600-boards', chooseBoard(settings.atari2600Boards(), info().checksum, isBoardId(value) ? value : null));
              }}
            >
              <option value={DETECTED} selected={chosen() === DETECTED}>Auto: {boardInfo(info().detected).label}</option>
              <For each={boardsFor(info().size).filter(board => board.id !== info().detected)}>
                {(board) => <option value={board.id} selected={chosen() === board.id}>{board.label}</option>}
              </For>
            </select>
          </div>
        )}
      </Show>
    </>
  );
}
