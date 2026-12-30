/** The TI-99/4A's Hardware-pane option: Extended BASIC in the empty cartridge port. */

import { setTi99ExtendedBasicEnabled } from '@/shell/media.ts';
import * as settings from '@/store/settings.ts';

export function Ti99HardwareSection() {
  return (
    <div class="multiface-row">
      <label
        class="mf-check"
        title="Put TI’s Extended BASIC in the cartridge port while it is empty. Most disks and listings need it. The first time it is downloaded from archive.org. The console restarts when this changes."
      >
        <input
          type="checkbox"
          checked={settings.ti99ExtendedBasic()}
          onChange={(e) => setTi99ExtendedBasicEnabled((e.target as HTMLInputElement).checked)}
        />
        Extended BASIC
      </label>
    </div>
  );
}
