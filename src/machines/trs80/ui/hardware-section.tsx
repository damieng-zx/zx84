/**
 * TRS-80 Hardware-pane options: the LDOS system disk. Contributed to the
 * generic Hardware pane via the UI manifest (`src/ui/machine-ui.ts`).
 */

import { setTrs80LdosEnabled } from '@/shell/media.ts';
import * as settings from '@/store/settings.ts';

export function Trs80HardwareSection() {
  return (
    <div class="multiface-row">
      <label class="mf-check" title="Boot LDOS 5.3.1 from drive :0 when no disk is in it, so a data disk can go in :1">
        <input
          type="checkbox"
          checked={settings.trs80Ldos()}
          onChange={(e) => setTrs80LdosEnabled((e.target as HTMLInputElement).checked)}
        />
        LDOS
      </label>
    </div>
  );
}
