/**
 * The CoCo's own Peripherals-pane code: plugging the disk controller in. It is
 * a cartridge, so it goes in or out with the power off (the machine does the
 * power cycle), once its ROM is in; and the CoCo 3's 512K upgrade.
 */

import { loadAuxRom } from '@/shell/rom.ts';
import type { PeripheralUi } from '@/ui/machine-ui.ts';
import { activeCoco } from './active.ts';
import { cocoDiskAuxRom } from '../aux-roms.ts';
import { Coco3Machine } from '../coco3-machine.ts';

export const cocoAddOnUi: PeripheralUi = {
  apply: {
    fdc: async (on) => {
      const m = activeCoco();
      if (!m) return;
      if (on === true && !m.fd500.romLoaded && !(await loadAuxRom(cocoDiskAuxRom(m)))) return;
      m.setFdcFitted(on === true);
    },
    ram512k: (on) => {
      const m = activeCoco();
      if (m instanceof Coco3Machine) m.setRamSize(on === true ? 512 : 128);
    },
  },
};
