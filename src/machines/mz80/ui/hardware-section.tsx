/** MZ-80 Hardware-pane option: go to BASIC at power-on. Contributed to the
 *  generic Hardware pane via the UI manifest (`src/ui/machine-ui.ts`). */

import { switchModel } from '@/shell/lifecycle.ts';
import { currentModel } from '@/state/machine-state.ts';
import * as settings from '@/store/settings.ts';

export function Mz80HardwareSection() {
  return (
    <div class="multiface-row">
      <label
        class="mf-check"
        title="The MZ-80K has no BASIC in ROM. This starts Sharp's tape BASIC, SP-5025, at power-on. The machine restarts when this changes."
      >
        <input
          type="checkbox"
          checked={settings.mz80Basic()}
          onChange={(e) => {
            const on = (e.target as HTMLInputElement).checked;
            settings.setMz80Basic(on);
            settings.persistSetting('mz80-basic', on ? 'on' : 'off');
            void switchModel(currentModel());
          }}
        />
        Start in BASIC
      </label>
    </div>
  );
}
