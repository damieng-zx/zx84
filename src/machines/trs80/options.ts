/**
 * The TRS-80's build-time fit, as the Hardware pane offers it: how much RAM,
 * whether the disk hardware is there, and the Model I lowercase modification.
 * Pure data and helpers; the machine reads the settings in `prepare`.
 *
 * RAM, from 0x4000 (Radio Shack sold each of these):
 *   - Model I: 4K or 16K in the keyboard unit, 32K or 48K with the
 *     Expansion Interface's RAM. "As shipped" is 16K, or 48K once the
 *     Expansion Interface is plugged in (a disk going in plugs it in).
 *   - Model III: 16K, 32K or 48K; as shipped, 48K.
 * The ROM's power-up probe (MEMORY SIZE? on the Model I, the Model III's
 * own) finds the top by writing and reading back, so less RAM is just less
 * memory for BASIC.
 */

import type { Trs80Model } from './models.ts';

export interface Trs80RamOption { readonly value: string; readonly label: string; readonly kb: number | null }

const M1_RAM: readonly Trs80RamOption[] = [
  { value: 'auto', label: 'As shipped (16K, 48K with the Expansion Interface)', kb: null },
  { value: '4', label: '4K', kb: 4 },
  { value: '16', label: '16K', kb: 16 },
  { value: '32', label: '32K (Expansion Interface)', kb: 32 },
  { value: '48', label: '48K (Expansion Interface)', kb: 48 },
];

const M3_RAM: readonly Trs80RamOption[] = [
  { value: 'auto', label: '48K', kb: null },
  { value: '32', label: '32K', kb: 32 },
  { value: '16', label: '16K', kb: 16 },
];

/** The RAM choices the model was sold with. */
export function trs80RamOptions(model: Trs80Model): readonly Trs80RamOption[] {
  return model === 'trs80m3' ? M3_RAM : M1_RAM;
}

/** The setting's choice if this model offers it, else 'As shipped'. */
export function trs80RamChoice(model: Trs80Model, setting: string): Trs80RamOption {
  const options = trs80RamOptions(model);
  return options.find(o => o.value === setting) ?? options[0];
}

/** RAM above 16K on a Model I lives in the Expansion Interface. */
export function trs80RamNeedsExpansion(model: Trs80Model, kb: number | null): boolean {
  return model === 'trs80m1' && kb !== null && kb > 16;
}
