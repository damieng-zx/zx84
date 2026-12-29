/** SAM Coupé Hardware-pane option: the internal RAM fitted. The ROM sizes
 *  memory at power-up, so a change rebuilds the machine. */

import { switchModel } from '@/shell/lifecycle.ts';
import { currentModel } from '@/state/machine-state.ts';
import * as settings from '@/store/settings.ts';

export function SamCoupeHardwareSection() {
  return (
    <div class="slider-row">
      <span class="slider-label" title="Internal RAM. The machine restarts when this changes.">RAM</span>
      <select
        value={settings.samRam()}
        onChange={(event) => {
          const value = (event.target as HTMLSelectElement).value as ReturnType<typeof settings.samRam>;
          settings.setSamRam(value);
          settings.persistSetting('sam-ram', value);
          void switchModel(currentModel());
        }}
      >
        <option value="256k">256K</option>
        <option value="512k">512K</option>
      </select>
    </div>
  );
}
