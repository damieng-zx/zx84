/** The Apple III's Hardware-pane option: its RAM. The ROM sizes it at power-on,
 *  so a change rebuilds the machine. */

import { For } from 'solid-js';
import { switchModel } from '@/shell/lifecycle.ts';
import { currentModel } from '@/state/machine-state.ts';
import * as settings from '@/store/settings.ts';
import { APPLE3_RAM_SIZES } from '../models.ts';

export function Apple3HardwareSection() {
  return (
    <div class="slider-row">
      <span
        class="slider-label"
        title={'RAM fitted. The Apple /// came with 128K and later 256K, as the Plus did; 512K is a third-party '
          + 'board and needs SOS 1.3. The machine rebuilds when this changes.'}
      >
        Memory
      </span>
      <select
        value={settings.apple3Ram()}
        onChange={(event) => {
          const value = (event.target as HTMLSelectElement).value as ReturnType<typeof settings.apple3Ram>;
          settings.setApple3Ram(value);
          settings.persistSetting('apple3-ram', value);
          void switchModel(currentModel());
        }}
      >
        <For each={APPLE3_RAM_SIZES}>{(size) => <option value={String(size)}>{size}K</option>}</For>
      </select>
    </div>
  );
}
