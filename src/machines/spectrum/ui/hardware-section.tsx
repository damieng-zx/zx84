/**
 * Spectrum-specific Hardware-pane options: the 16K/48K board issue and the
 * Scorpion's Magic button — facts of the board itself. The add-on interfaces
 * (Multiface, +D, Interface 1, Beta Disk, …) are the Peripherals pane's, listed
 * in `add-ons.ts`. Contributed to the generic Hardware pane via the UI manifest
 * (`src/ui/machine-ui.ts`).
 *
 * A machine `ui/` file — the only Spectrum files allowed to import solid-js and
 * the shell/settings/state layers. It reaches its own machine directly (same
 * machine folder).
 */

import { Show } from 'solid-js';
import { currentModel } from '@/state/machine-state.ts';
import { activeSpectrum } from '@/machines/spectrum/ui/active.ts';
import { triggerScorpionMagic } from '@/machines/spectrum/ui/hardware-actions.ts';
import { hasBoardIssueOption, isScorpionClass } from '@/machines/spectrum/models.ts';
import * as settings from '@/store/settings.ts';

export function SpectrumHardwareSection() {
  return (
    <>
      <Show when={hasBoardIssueOption(currentModel())}>
        <div class="slider-row">
          <span
            class="slider-label"
            title={'Which board the 16K/48K is built on. Port 0xFE bit 6 reads back the last OUT: '
              + 'on an Issue 1/2 board it follows bits 3 (MIC) and 4 (EAR), on an Issue 3 bit 4 alone. '
              + 'Some early games (Abu Simbel Profanation, Rasputin) only read the keyboard on Issue 2.'}
          >
            Model
          </span>
          <select
            value={settings.spectrumIssue2() ? 'issue2' : 'issue3'}
            onChange={(event) => {
              const on = (event.target as HTMLSelectElement).value === 'issue2';
              settings.setSpectrumIssue2(on);
              settings.persistSetting('spectrum-issue2', on ? 'on' : 'off');
              // A board fact read on every port-0xFE IN: no reset needed.
              activeSpectrum()?.setBoardIssue2(on);
            }}
          >
            <option value="issue2">Issue 1/2</option>
            <option value="issue3">Issue 3</option>
          </select>
        </div>
      </Show>
      <Show when={isScorpionClass(currentModel())}>
        <div class="multiface-row">
          <span title="The Scorpion's Magic button: an NMI into the shadow service monitor">Magic button</span>
          <button
            class="mf-trigger"
            title="Press Magic (NMI into the service monitor)"
            aria-label="Press the Scorpion Magic button"
            onClick={triggerScorpionMagic}
          />
        </div>
      </Show>
    </>
  );
}
