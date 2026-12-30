/**
 * Fitting and removing peripherals — the one path every Peripherals-pane row
 * (and the pane's Reset) goes through.
 *
 * A machine describes its add-ons as data (`MachineUiCapabilities.peripherals`);
 * this module writes the setting that fits one, removes whatever it excludes,
 * and makes the change take effect: through the machine's own applier when its
 * `ui/` folder supplies one, else by the entry's `fit` (a settings re-pump or a
 * rebuild). Machine-blind: it never names a machine.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';
import { isFittedValue, peripheralWrites, type PeripheralValue } from '@/shell/peripheral-rules.ts';
import { currentModel } from '@/state/machine-state.ts';
import * as settings from '@/store/settings.ts';
import { applyDisplaySettings } from '@/shell/settings.ts';
import { switchModel } from '@/shell/lifecycle.ts';
import { applyBootDisk } from '@/shell/media.ts';

export { isFittedValue, peripheralWrites, removedValue, type PeripheralValue } from '@/shell/peripheral-rules.ts';

/** Whether the peripheral is fitted now (reactive inside a tracking scope). */
export function isFitted(info: PeripheralInfo): boolean {
  return isFittedValue(info, settings.settingValue(info.setting));
}

/** Write (and persist) one peripheral's setting. */
function writeSetting(info: PeripheralInfo, value: PeripheralValue): void {
  const ok = typeof value === 'boolean'
    ? settings.setFlagSetting(info.setting, value)
    : settings.setTextSetting(info.setting, value);
  if (!ok) console.warn(`Peripheral ${info.id}: '${info.setting}' is not a ${typeof value} setting`);
}

/** A machine's own code for fitting one of its peripherals. */
export type PeripheralApplier = (value: PeripheralValue) => void | Promise<void>;

/**
 * Fit or remove `info`. `apply`, when the machine supplies one, runs after the
 * settings are written and replaces the generic effect; otherwise the machine
 * is rebuilt if any changed peripheral needs that, else the settings are
 * re-pumped so the machine applies them live.
 */
export async function setPeripheral(
  list: readonly PeripheralInfo[],
  info: PeripheralInfo,
  value: PeripheralValue,
  apply?: PeripheralApplier,
): Promise<void> {
  const writes = peripheralWrites(list, info, value, isFitted);
  for (const w of writes) writeSetting(w.info, w.value);
  if (apply) {
    await apply(value);
  } else if (writes.some(w => w.info.fit === 'rebuild')) {
    await switchModel(currentModel());
  } else {
    applyDisplaySettings();
    // An add-on can decide whether the machine offers its hidden boot disk.
    void applyBootDisk();
  }
}
