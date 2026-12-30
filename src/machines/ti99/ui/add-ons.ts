/**
 * The TI-99/4A's own Peripherals-pane code: the speech synthesizer goes on once
 * its vocabulary has been fetched, or without it, and the disk controller once its
 * ROM has.
 */

import { loadAuxRom } from '@/shell/rom.ts';
import type { PeripheralUi } from '@/ui/machine-ui.ts';
import { ti99DiskRom } from '../disk-rom.ts';
import { ti99SpeechRom } from '../ti99-speech.ts';
import { activeTi99 } from './active.ts';

export const ti99AddOnUi: PeripheralUi = {
  apply: {
    speech: async (on) => {
      const m = activeTi99();
      if (!m) return;
      if (on === true && !m.speech.vocabulary) await loadAuxRom(ti99SpeechRom(m.speech));
      m.setSpeech(on === true);
    },
    disk: async (on) => {
      const m = activeTi99();
      if (!m) return;
      if (on === true && !m.disk.romLoaded) await loadAuxRom(ti99DiskRom((data) => m.disk.loadRom(data)));
      m.setDisk(on === true);
    },
  },
};
