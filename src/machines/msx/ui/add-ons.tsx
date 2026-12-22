/**
 * The MSX's own Peripherals-pane code: fitting the floppy disk interface. The
 * BIOS finds the Disk BASIC ROM in its power-on slot scan, so the card only
 * takes effect after a reset (and once its ROM is in).
 */

import { resetMachine } from '@/shell/lifecycle.ts';
import { loadAuxRom } from '@/shell/rom.ts';
import type { PeripheralUi } from '@/ui/machine-ui.ts';
import { activeMsx } from './active.ts';
import { msxDiskAuxRom } from '../aux-roms.ts';

export const msxAddOnUi: PeripheralUi = {
  apply: {
    floppy: async (on) => {
      const m = activeMsx();
      if (!m) return;
      m.setFloppyEnabled(on === true);
      if (on === true && !m.diskIf.romLoaded) await loadAuxRom(msxDiskAuxRom(m));
      resetMachine();
    },
  },
};
