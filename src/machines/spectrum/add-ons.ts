/**
 * The Spectrum's add-ons, as the Peripherals pane lists them. Pure data (a
 * function of the model), read through the descriptor; the fitting code for the
 * interfaces that load a ROM lives in `ui/add-ons.tsx`.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import {
  isPlusDCapable, isInterface1Capable, isUspeechCapable, isBetaDiskCapable, hasBuiltinBetaDisk, isSaaCardCapable, isTimexClass,
  type SpectrumModel,
} from './models.ts';
import { variantForModel, variantLabel } from './peripherals/multiface.ts';

export function spectrumAddOns(model: MachineModel): PeripheralInfo[] {
  const m = model as SpectrumModel;
  // The Timex board decodes only its own ports: an edge-connector interface
  // that expects Sinclair decoding cannot be fitted.
  const sinclairBus = !isTimexClass(m);
  const list: PeripheralInfo[] = [];
  if (isPlusDCapable(m)) {
    list.push({
      id: 'plusd', label: 'MGT +D', category: 'storage', setting: 'plusd', fit: 'rebuild',
      title: 'MGT +D disk interface (G+DOS, drives C:/D:)',
      excludes: ['betadisk'], romFailId: 'plusd',
    });
  }
  if (isInterface1Capable(m)) {
    list.push({
      id: 'interface1', label: 'ZX Interface 1', category: 'storage', setting: 'interface1', fit: 'rebuild',
      title: 'ZX Interface 1 — shadow ROM + 8 microdrives',
      excludes: ['betadisk'], romFailId: 'interface1',
    });
  }
  if (isBetaDiskCapable(m) && !hasBuiltinBetaDisk(m)) {
    list.push({
      id: 'betadisk', label: 'Beta Disk/TR-DOS', category: 'storage', setting: 'betadisk', fit: 'rebuild',
      title: 'Beta Disk interface (TR-DOS, drives A:/B:)',
      // Beta, +D and IF1 all overlay slot 0.
      excludes: ['plusd', 'interface1'], romFailId: 'betadisk',
    });
  }
  list.push({
    id: 'ulaplus', label: 'ULAplus', category: 'video', setting: 'ulaplus', fit: 'live',
    title: 'ULAplus — 64-colour palette (256 colours to choose from) on ports 0xBF3B / 0xFF3B, for software written for it',
  });
  list.push({
    id: 'specdrum', label: 'SpecDrum', category: 'sound', setting: 'specdrum', fit: 'live',
    title: 'Cheetah SpecDrum — 8-bit DAC on port 0xDF (own volume slider in the Sound pane)',
  });
  if (isSaaCardCapable(m)) {
    list.push({
      id: 'saa1099', label: 'SAA1099 sound card', category: 'sound', setting: 'saa1099', fit: 'live',
      title: 'SAA1099 sound card — the SAM Coupé\'s six-channel stereo chip on ports 0x00FF / 0x01FF, as on the ZXM-SoundCard',
      // Both answer OUTs to port 0xFF.
      excludes: ['vtx5000'],
    });
  }
  if (isUspeechCapable(m)) {
    list.push({
      id: 'uspeech', label: 'Currah µSpeech', category: 'sound', setting: 'uspeech', fit: 'rebuild',
      title: 'Currah µSpeech — SP0256-AL2 speech synthesiser (LET s$="…" in BASIC)',
      romFailId: 'uspeech',
    });
  }
  if (sinclairBus) {
    list.push({
      id: 'vtx5000', label: 'VTX-5000', category: 'comms', setting: 'vtx5000', fit: 'live',
      title: 'Prism VTX-5000 viewdata modem, with its own ROM',
      excludes: ['saa1099'], romFailId: 'vtx5000',
    });
    list.push({
      id: 'multiface', label: variantLabel(variantForModel(m)), category: 'utility', setting: 'multiface', fit: 'live',
      title: 'Romantic Robot Multiface freeze interface: the red button stops the program for saving or poking',
      romFailId: 'multiface',
    });
  }
  return list;
}
