/**
 * MSX-specific Hardware-pane options: the mapper of the cartridge in slot 1
 * (shown while one is inserted). The floppy disk interface is the Peripherals
 * pane's, listed in `add-ons.ts`.
 *
 * Contributed to the generic Hardware pane through the UI manifest
 * (`src/ui/machine-ui.ts`). A machine `ui/` file — one of the few MSX files
 * allowed to import solid-js and the shell/settings/state layers.
 */

import { For, Show, createMemo, createSignal } from 'solid-js';
import { resetMachine } from '@/shell/lifecycle.ts';
import { cartridgeName } from '@/state/machine-state.ts';
import { activeMsx } from '@/machines/msx/ui/active.ts';
import { MSX_MAPPERS, guessMegaRomMapper, isMegaRom, isMsxMapper } from '@/machines/msx/msx-cartridge.ts';

/** The cartridge mapper override: re-inserts the cartridge with the chosen
 *  board and power-cycles. "Automatic" goes back to the guessed one. */
function MsxMapperRow() {
  // Bumped after a change, since the mapper lives on the machine, not in a signal.
  const [version, setVersion] = createSignal(0);
  const current = (): string => {
    version();
    cartridgeName();
    return activeMsx()?.memory.cartridgeMapper ?? 'plain';
  };
  // A memo: every option asks, and the guess reads the whole image.
  const guessed = createMemo((): string => {
    version();
    cartridgeName();
    const rom = activeMsx()?.memory.cartridgeRom;
    if (!rom) return 'plain';
    return isMegaRom(rom) ? guessMegaRomMapper(rom) : 'plain';
  });
  return (
    <div class="slider-row">
      <span
        class="slider-label"
        title={'The bank-switching board of the cartridge in slot 1. It is guessed from the ROM; '
          + 'battery-backed SRAM often does not show in the code, so pick those boards here. '
          + 'Changing it power-cycles the machine.'}
      >
        Cartridge mapper
      </span>
      <select
        value={current()}
        onChange={(event) => {
          const value = (event.target as HTMLSelectElement).value;
          const m = activeMsx();
          if (!m || !isMsxMapper(value)) return;
          m.setCartridgeMapper(value);
          setVersion(version() + 1);
          resetMachine();
        }}
      >
        <For each={MSX_MAPPERS}>
          {option => (
            <option value={option.id}>
              {option.id === guessed() ? `${option.label} — detected` : option.label}
            </option>
          )}
        </For>
      </select>
    </div>
  );
}

export function MsxHardwareSection() {
  return (
    <Show when={cartridgeName()}>
      <MsxMapperRow />
    </Show>
  );
}
