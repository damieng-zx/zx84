/**
 * The BBC Micro's Hardware-pane option: how much RAM the Model B+ has. The 128K
 * is the 64K with 64K of sideways RAM on the same board, which the DFS looks
 * for at reset, so a change rebuilds the machine.
 */

import { Show } from 'solid-js';
import { currentModel } from '@/state/machine-state.ts';
import { switchModel } from '@/shell/lifecycle.ts';
import * as settings from '@/store/settings.ts';
import { isBbcPlus, type BbcPlusRam } from '../models.ts';

export function BbcHardwareSection() {
  return (
    <Show when={isBbcPlus(currentModel())}>
      <div class="slider-row">
        <span
          class="slider-label"
          title={'RAM fitted. Both sizes have the 20K shadow screen and 12K of paged RAM; 128K adds 64K of '
            + 'sideways RAM in banks 0, 1, 12 and 13. The machine rebuilds when this changes.'}
        >
          Memory
        </span>
        <select
          value={settings.bbcPlusRam()}
          onChange={(event) => {
            const value = (event.target as HTMLSelectElement).value as BbcPlusRam;
            settings.setBbcPlusRam(value);
            settings.persistSetting('bbc-plus-ram', value);
            void switchModel(currentModel());
          }}
        >
          <option value="64">64K</option>
          <option value="128">128K</option>
        </select>
      </div>
    </Show>
  );
}
