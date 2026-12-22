/**
 * The rules for fitting peripherals, kept pure (no settings, no machine) so
 * they can be tested on their own: what counts as fitted, and which settings
 * fitting one writes. `peripherals.ts` applies them.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';

/** A setting value that fits or removes a peripheral. */
export type PeripheralValue = boolean | string;

/** The value that means "not fitted": off for a switch, `none` for a choice. */
export function removedValue(info: PeripheralInfo): PeripheralValue {
  return info.choices ? 'none' : false;
}

/** Whether a value of this peripheral's setting means it is fitted. */
export function isFittedValue(info: PeripheralInfo, value: unknown): boolean {
  return info.choices ? value !== undefined && value !== 'none' : value === true;
}

/**
 * The setting writes that fitting `info` with `value` makes: its own, then one
 * removal per excluded peripheral that `fitted` says is in. Removing a
 * peripheral (or choosing `none`) excludes nothing. Pure, so the rules can be
 * tested without a machine.
 */
export function peripheralWrites(
  list: readonly PeripheralInfo[],
  info: PeripheralInfo,
  value: PeripheralValue,
  fitted: (other: PeripheralInfo) => boolean,
): { info: PeripheralInfo; value: PeripheralValue }[] {
  const writes = [{ info, value }];
  if (!isFittedValue(info, value)) return writes;
  for (const id of info.excludes ?? []) {
    const other = list.find(p => p.id === id);
    if (other && other !== info && fitted(other)) writes.push({ info: other, value: removedValue(other) });
  }
  return writes;
}
