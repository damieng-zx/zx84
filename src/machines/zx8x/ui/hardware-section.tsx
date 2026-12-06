/**
 * ZX80/ZX81 Hardware-pane options: VSYNC sound, the buzz the sync pulses put on
 * the TV's sound (a property of the machine, not an add-on). The RAM pack,
 * graphics boards, ZON X-81, ZX Printer and Chroma 81 are the Peripherals
 * pane's, listed in `add-ons.ts`.
 */

import { applyDisplaySettings } from '@/shell/settings.ts';
import * as settings from '@/store/settings.ts';

export function Zx8xHardwareSection() {
  return (
    <div class="multiface-row">
      <label
        class="mf-check"
        title="Mix the vertical sync / MIC line into the sound: the buzz a TV picks up, and what SAVE sounds like"
      >
        <input
          type="checkbox"
          checked={settings.zx8xVsyncSound()}
          onChange={(event) => {
            const on = event.currentTarget.checked;
            settings.setZx8xVsyncSound(on);
            settings.persistSetting('zx8x-vsync-sound', on ? 'on' : 'off');
            // Only the mixer changes: re-read the settings, no rebuild.
            applyDisplaySettings();
          }}
        />
        VSYNC sound
      </label>
    </div>
  );
}
