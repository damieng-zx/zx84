/** The Thomsons' own Peripherals-pane code: the disk drives need their
 *  controller's ROM before they can be plugged in. */

import { loadAuxRom } from '@/shell/rom.ts';
import { applyDisplaySettings } from '@/shell/settings.ts';
import { setFlagSetting } from '@/store/settings.ts';
import type { PeripheralUi } from '@/ui/machine-ui.ts';
import { diskRomRequest } from '../cd90-640.ts';
import { DISK_SETTING } from '../meta.ts';
import { activeThomson } from './active.ts';

export const thomsonAddOnUi: PeripheralUi = {
  apply: {
    disk: async (on) => {
      const m = activeThomson();
      if (on === true && m && !m.disk.rom && !(await loadAuxRom(diskRomRequest((data) => m.loadDiskRom(data))))) {
        setFlagSetting(DISK_SETTING, false);
      }
      applyDisplaySettings();
    },
  },
};
