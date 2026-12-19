import { loadAuxRom } from '@/shell/rom.ts';
import type { PeripheralUi } from '@/ui/machine-ui.ts';
import { dragonDosRom } from '../dragondos.ts';
import { activeDragon } from './active.ts';

export const dragonAddOnUi: PeripheralUi = {
  apply: {
    fdc: async (on) => {
      const m = activeDragon();
      if (!m) return;
      if (on === true && !m.dos.romLoaded && !(await loadAuxRom(dragonDosRom(m)))) return;
      if (activeDragon() === m) m.setFdcFitted(on === true);
    },
  },
};
