/** The Einstein's own Peripherals-pane code: the speech synthesiser needs its
 *  chip's ROM before it can be plugged in. */

import { loadAuxRom } from '@/shell/rom.ts';
import { applyDisplaySettings } from '@/shell/settings.ts';
import { setFlagSetting } from '@/store/settings.ts';
import type { PeripheralUi } from '@/ui/machine-ui.ts';
import { einsteinSpeechRom } from '../speech-unit.ts';
import { activeEinstein } from './active.ts';

export const einsteinAddOnUi: PeripheralUi = {
  apply: {
    speech: async (on) => {
      const speech = activeEinstein()?.speech;
      if (on === true && speech && !speech.chip.romLoaded && !(await loadAuxRom(einsteinSpeechRom(speech)))) {
        setFlagSetting('einstein-speech', false);
      }
      applyDisplaySettings();
    },
  },
};
