/**
 * CPC-specific Hardware-pane options: the board's fit — CRTC type and the PPI
 * configuration links. The add-ons (DDI-1, ParaDOS, RAM expansion, Multiface
 * Two) are the Peripherals pane's, listed in `add-ons.ts`. Contributed to the
 * generic Hardware pane via the UI manifest (`src/ui/machine-ui.ts`). The fit
 * is read when the machine is built, so changing it rebuilds the machine.
 */

import { For, Show } from 'solid-js';
import { switchModel } from '@/shell/lifecycle.ts';
import { currentModel } from '@/state/machine-state.ts';
import type { CpcModel } from '@/machines/cpc/models.ts';
import {
  CPC_CRTC_TYPES, CPC_MANUFACTURERS, cpcTakesClassicOptions,
} from '@/machines/cpc/options.ts';
import * as settings from '@/store/settings.ts';

const CRTC_LABELS: Record<number, { label: string; title: string }> = {
  0: { label: 'Type 0 (HD6845S)', title: 'Hitachi HD6845S / UMC UM6845' },
  1: { label: 'Type 1 (UM6845R)', title: 'UMC UM6845R: status register, fixed 16-line VSYNC' },
  2: { label: 'Type 2 (MC6845)', title: 'Motorola MC6845: fixed 16-line VSYNC' },
  3: { label: 'Type 3 (ASIC)', title: "AMS40489 behaviour, as in the cost-down 6128's Pre-ASIC (type 4)" },
};

/** Rebuild the machine so a build-time fit (CRTC, RAM, interface) applies. */
function rebuild(): void {
  void switchModel(currentModel());
}

/** One labelled select bound to a string setting that rebuilds the machine. */
function FitSelect(props: {
  label: string; title: string; key: string; value: string;
  set: (v: string) => void; options: readonly { value: string; label: string; title?: string }[];
}) {
  return (
    <div class="slider-row">
      <span class="slider-label" title={props.title}>{props.label}</span>
      <select
        value={props.value}
        onChange={(event) => {
          const value = (event.target as HTMLSelectElement).value;
          props.set(value);
          settings.persistSetting(props.key, value);
          rebuild();
        }}
      >
        <For each={props.options}>
          {option => <option value={option.value} title={option.title}>{option.label}</option>}
        </For>
      </select>
    </div>
  );
}

export function CpcHardwareSection() {
  const model = () => currentModel() as CpcModel;
  return (
    <>
      <Show when={cpcTakesClassicOptions(model())}>
        <FitSelect
          label="CRTC"
          title={'Which 6845 CRTC is fitted. 464/664/6128s shipped with several, which differ in '
            + 'register read-back, the status register, VSYNC width and some raster edge cases. '
            + 'The machine rebuilds when this changes.'}
          key="cpc-crtc-type"
          value={settings.cpcCrtcType()}
          set={settings.setCpcCrtcType}
          options={CPC_CRTC_TYPES.map(t => ({ value: String(t), ...CRTC_LABELS[t] }))}
        />
      </Show>
      <FitSelect
        label="Name links"
        title={'Links LK1-LK3 on the board, read through PPI port B: the distributor name the '
          + 'firmware shows when it starts. The machine rebuilds when this changes.'}
        key="cpc-manufacturer"
        value={settings.cpcManufacturer()}
        set={settings.setCpcManufacturer}
        options={CPC_MANUFACTURERS.map(m => ({ value: m.id, label: m.label }))}
      />
      <FitSelect
        label="Refresh link"
        title={'Link LK4, read through PPI port B: the firmware programs a 50 Hz or 60 Hz '
          + 'display from it. The machine rebuilds when this changes.'}
        key="cpc-refresh"
        value={settings.cpcRefresh()}
        set={settings.setCpcRefresh}
        options={[{ value: '50', label: '50 Hz' }, { value: '60', label: '60 Hz' }]}
      />
    </>
  );
}
