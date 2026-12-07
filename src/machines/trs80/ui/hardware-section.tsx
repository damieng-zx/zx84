/**
 * TRS-80 Hardware-pane options: the build-time fit (RAM, the Expansion
 * Interface or the Model III's disk drives, the Model I lowercase
 * modification; see options.ts), which rebuilds the machine when it changes,
 * and the LDOS system disk, which applies at once. Contributed to the generic
 * Hardware pane via the UI manifest (`src/ui/machine-ui.ts`).
 */

import { For, Show } from 'solid-js';
import { switchModel } from '@/shell/lifecycle.ts';
import { setTrs80LdosEnabled } from '@/shell/media.ts';
import { currentModel } from '@/state/machine-state.ts';
import * as settings from '@/store/settings.ts';
import { isTrs80Model, type Trs80Model } from '../models.ts';
import { trs80RamChoice, trs80RamNeedsExpansion, trs80RamOptions } from '../options.ts';

/** Persist a build-time setting and rebuild the machine so it applies. */
function refit(key: string, value: string): void {
  settings.persistSetting(key, value);
  void switchModel(currentModel());
}

export function Trs80HardwareSection() {
  const model = (): Trs80Model => {
    const m = currentModel();
    return isTrs80Model(m) ? m : 'trs80m1';
  };
  const model1 = () => model() === 'trs80m1';
  const ram = () => trs80RamChoice(model(), settings.trs80Ram());
  const expansionForced = () => trs80RamNeedsExpansion(model(), ram().kb);

  return (
    <>
      <div class="slider-row">
        <span class="slider-label" title="RAM from 4000. The machine restarts when this changes.">RAM</span>
        <select
          value={ram().value}
          onChange={(e) => {
            const v = (e.target as HTMLSelectElement).value;
            settings.setTrs80Ram(v);
            refit('trs80-ram', v);
          }}
        >
          <For each={trs80RamOptions(model())}>
            {option => <option value={option.value}>{option.label}</option>}
          </For>
        </select>
      </div>
      <div class="multiface-row">
        <label
          class="mf-check"
          title={model1()
            ? 'The Expansion Interface: the disk controller and drives, the clock interrupt and the RAM above 16K. '
              + 'Putting a disk in a drive plugs it in. The machine restarts when this changes.'
            : 'The disk controller and drives. Putting a disk in a drive fits them. The machine restarts when this changes.'}
        >
          <input
            type="checkbox"
            checked={settings.trs80Expansion() || expansionForced()}
            disabled={expansionForced()}
            onChange={(e) => {
              const on = (e.target as HTMLInputElement).checked;
              settings.setTrs80Expansion(on);
              refit('trs80-expansion', on ? 'on' : 'off');
            }}
          />
          {model1() ? 'Expansion Interface' : 'Disk drives'}
        </label>
        <Show when={model1()}>
          <label
            class="mf-check"
            title="The lowercase modification: video RAM keeps bit 6, so lower case shows. The machine restarts when this changes."
          >
            <input
              type="checkbox"
              checked={settings.trs80Lowercase()}
              onChange={(e) => {
                const on = (e.target as HTMLInputElement).checked;
                settings.setTrs80Lowercase(on);
                refit('trs80-lowercase', on ? 'on' : 'off');
              }}
            />
            Lowercase
          </label>
        </Show>
        <label class="mf-check" title="Boot LDOS 5.3.1 from drive :0 when no disk is in it, so a data disk can go in :1">
          <input
            type="checkbox"
            checked={settings.trs80Ldos()}
            onChange={(e) => setTrs80LdosEnabled((e.target as HTMLInputElement).checked)}
          />
          LDOS
        </label>
      </div>
    </>
  );
}
