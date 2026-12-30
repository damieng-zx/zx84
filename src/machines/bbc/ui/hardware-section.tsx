/**
 * The BBC Micro's Hardware-pane options. The Model B+: how much RAM it has. The
 * 128K is the 64K with 64K of sideways RAM on the same board, which the DFS
 * looks for at reset, so a change rebuilds the machine. The Masters: a way back
 * from a `*CONFIGURE` that stops one starting, as that outlives a reset.
 */

import { Show } from 'solid-js';
import { currentModel } from '@/state/machine-state.ts';
import { switchModel } from '@/shell/lifecycle.ts';
import * as settings from '@/store/settings.ts';
import { isBbcCompact, isBbcMaster, isBbcPlus, type BbcPlusRam } from '../models.ts';
import { activeBbc } from './active.ts';

export function BbcHardwareSection() {
  return (<>
    <Show when={isBbcMaster(currentModel())}>
      <div class="slider-row">
        <span class="slider-label" title="What *CONFIGURE sets, which the machine keeps from one session to the next">
          Configuration
        </span>
        <button
          class="btn btn-sm"
          style={{ width: 'auto' }}
          title={`Put every *CONFIGURE setting back to its default: BASIC, the ${isBbcCompact(currentModel()) ? 'ADFS' : 'DFS'}, Mode 7. Takes effect at the next reset.`}
          onClick={() => activeBbc()?.restoreConfiguration()}
        >
          Restore
        </button>
      </div>
    </Show>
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
  </>);
}
