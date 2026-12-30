/**
 * PET Hardware-pane options: the RAM of a 2001, the only PET here that was sold
 * with less than 32K. It is fitted at build time, so a change rebuilds the
 * machine.
 */

import { For, Show } from 'solid-js';
import { PET_RAM_BYTES } from '@/machines/pet/options.ts';
import { currentModel } from '@/state/machine-state.ts';
import { switchModel } from '@/shell/lifecycle.ts';
import * as settings from '@/store/settings.ts';

type Ram = ReturnType<typeof settings.petRam>;

export function PetHardwareSection() {
  return (
    <Show when={currentModel() === 'pet2001'}>
      <div class="slider-row">
        <span
          class="slider-label"
          title="The 2001 came with 4K or 8K, and an expansion board took it to 32K. The machine rebuilds when this changes."
        >
          RAM
        </span>
        <select
          value={settings.petRam()}
          onChange={(event) => {
            const value = (event.target as HTMLSelectElement).value as Ram;
            settings.setPetRam(value);
            settings.persistSetting('pet-ram', value);
            void switchModel(currentModel());
          }}
        >
          <For each={Object.keys(PET_RAM_BYTES) as Ram[]}>
            {(kb) => <option value={kb}>{kb.toUpperCase()}</option>}
          </For>
        </select>
      </div>
    </Show>
  );
}
